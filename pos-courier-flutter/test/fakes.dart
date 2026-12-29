import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pos_courier/api.dart';
import 'package:pos_courier/app_state.dart';

class MemoryStore implements SessionStore {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String v) async => value = v;
  @override
  Future<void> clear() async => value = null;
}

Map<String, dynamic> order(int id, {String? status}) => {
      'id': id,
      'ref_no': 'DLV-20261229-000$id',
      'address': 'ул. Навои 12, подъезд $id',
      'lat': 41.3,
      'lng': 69.2,
      'item_count': 2,
      'delivery_fee': 15000,
      'total': 1037500.5,
      'created_at': '2026-12-29T09:30:00Z',
      if (status != null) ...{
        'status': status,
        'customer_name': 'Али',
        'phone': '+998901234567',
        'comment': 'Домофон не работает, позвоните',
        'allowed_statuses': {
          'packed': ['delivering'],
          'delivering': ['delivered'],
        }[status] ?? [],
        'items': [
          {'name': 'Рис Лазер', 'unit': 'шт', 'qty': 2, 'subtotal': 20000},
          {'name': 'Чай зелёный', 'unit': 'шт', 'qty': 1, 'subtotal': 2500.5},
        ],
      },
    };

/// A small pos-cloud with the same rules as the real courier routes.
class FakeCloud {
  List<int> available = [1, 2];
  Map<int, String> mine = {};
  List<(int, String)> delivered = [];
  bool validToken = true;
  bool down = false;

  /// The newest published app; null when the cloud has none.
  String? latestVersion;
  final String version;
  FakeCloud({this.version = ''});

  /// Saves the next change but loses the answer.
  bool loseAnswer = false;

  late final state = AppState(
      api: Api(MockClient(_handle)), store: MemoryStore(), onNewOrder: () => alerts++, version: version);
  int alerts = 0;

  Future<http.Response> _handle(http.Request req) async {
    if (down) throw http.ClientException('offline');
    http.Response json(Object body, [int status = 200]) => http.Response.bytes(
        utf8.encode(jsonEncode(body)), status, headers: {'content-type': 'application/json'});
    final path = req.url.path.replaceFirst('/api/delivery/courier', '');
    if (path == '/apps/courier/latest') {
      return latestVersion == null ? json({'code': 'not_found'}, 404) : json({'version': latestVersion});
    }
    if (path == '/login') {
      if (jsonDecode(req.body)['code'] != 'GOOD') {
        return json({'code': 'invalid_code', 'error': 'Код не подошёл'}, 400);
      }
      return json({'token': 't', 'courier': {'id': 1, 'name': 'Бек'}, 'store_name': 'Baraka'});
    }
    if (!validToken || req.headers['Authorization'] != 'Bearer t') {
      return json({'code': 'unauthorized', 'error': 'Войдите заново'}, 401);
    }
    if (path == '/orders') {
      return json({
        'available': [for (final id in available) order(id)],
        'mine': [for (final e in mine.entries) order(e.key, status: e.value)],
      });
    }
    if (path == '/today') {
      return json({
        'count': delivered.length,
        'total': delivered.length * 1037500.5,
        'fees': delivered.length * 15000,
        'by_method': {
          for (final m in ['cash', 'uzcard', 'humo'])
            m: delivered.where((d) => d.$2 == m).length * 1037500.5
        },
        'orders': [
          for (final (id, m) in delivered)
            {...order(id), 'payment_method': m, 'delivered_at': '2026-12-29T10:00:00Z'}
        ],
      });
    }
    final match = RegExp(r'^/orders/(\d+)/(\w+)$').firstMatch(path);
    if (match == null) return json({'ok': true});
    final id = int.parse(match[1]!);
    if (match[2] == 'take') {
      if (!available.remove(id)) {
        return json({'code': 'already_taken', 'error': 'Заказ уже взял другой курьер'}, 409);
      }
      mine[id] = 'packed';
    } else if (match[2] == 'release') {
      mine.remove(id);
      available.add(id);
    } else {
      final body = jsonDecode(req.body);
      if (body['status'] == 'delivered') {
        mine.remove(id);
        delivered.add((id, body['payment_method']));
      } else {
        mine[id] = body['status'];
      }
    }
    if (loseAnswer) {
      loseAnswer = false;
      throw http.ClientException('lost');
    }
    return json(order(id, status: mine[id] ?? 'delivered'));
  }
}
