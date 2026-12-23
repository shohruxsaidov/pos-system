import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pos_mobile_flutter/main.dart';
import 'package:pos_mobile_flutter/screens/login_screen.dart';
import 'package:pos_mobile_flutter/services/api_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _barcode = '3800034960069';
const _product = {
  'id': 4688, 'name': 'Areon ml', 'barcode': _barcode, 'price': 15000,
  'cost': 12000, 'unit': 'штук', 'stock_qty': -1, 'is_active': 1,
  'barcodes': <Map<String, dynamic>>[],
};

String _validToken = 'old';
bool _offline = false;

Future<http.Response> _backend(http.Request req) async {
  http.Response reply(int code, Object body) => http.Response.bytes(
      utf8.encode(jsonEncode(body)), code,
      request: req, headers: {'content-type': 'application/json; charset=utf-8'});
  final path = req.url.path;
  if (path == '/health') return reply(200, {'status': 'ok'});
  if (_offline) throw http.ClientException('connection refused');
  final users = [
    {'id': 1, 'name': 'Admin', 'role': 'admin'},
    {'id': 3, 'name': 'Cashier 1', 'role': 'cashier'},
  ];
  if (path == '/api/auth/users') return reply(200, users);
  if (path == '/api/auth/login') {
    final id = jsonDecode(req.body)['user_id'];
    return reply(200, {
      'token': _validToken,
      'user': users.firstWhere((u) => u['id'] == id),
    });
  }
  if (req.headers['Authorization'] != 'Bearer $_validToken') {
    return reply(401, {'error': 'Unauthorized'});
  }
  if (path == '/api/products/barcode/$_barcode') return reply(200, _product);
  if (path.startsWith('/api/products/barcode/')) {
    return reply(404, {'error': 'Product not found'});
  }
  if (path == '/api/products') {
    final hit = req.url.queryParameters['search'] == _barcode;
    return reply(200, {'data': hit ? [_product] : []});
  }
  return reply(200, []);
}

Future<void> _settle(WidgetTester t) async {
  for (var i = 0; i < 12; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<void> _start(WidgetTester t) async {
  // Wider than a phone: the test font draws every glyph as a full square.
  t.view.physicalSize = const Size(1800, 2796);
  t.view.devicePixelRatio = 3;
  addTearDown(t.view.reset);
  _validToken = 'old';
  _offline = false;
  SharedPreferences.setMockInitialValues({});
  apiService.setToken(null);
  await t.pumpWidget(const ProviderScope(child: PosApp()));
  await _settle(t);
  await _login(t, 'Admin');
  await t.tap(find.text('Поступление'));
  await _settle(t);
}

Future<void> _login(WidgetTester t, String name) async {
  await t.tap(find.text(name));
  await _settle(t);
  for (final k in ['5', '1', '8', '6']) {
    await t.tap(find.text(k).last);
    await t.pump();
  }
  await _settle(t);
}

Future<void> _openSheetAndSearch(WidgetTester t, String q) async {
  await t.tap(find.byIcon(Icons.add).first);
  await _settle(t);
  await t.enterText(find.byType(TextField).last, q);
  await _settle(t);
}

Future<void> _stop(WidgetTester t) async {
  await t.pumpWidget(const SizedBox());
  await t.pump(const Duration(seconds: 11));
}

void main() {
  // The singleton picks up its http client on first use.
  setUpAll(() => http.runWithClient(
      () => apiService.setToken(null), () => MockClient(_backend)));

  testWidgets('expired session: log in again, keep the receipt, retry',
      (t) async {
    await _start(t);
    await _openSheetAndSearch(t, _barcode);
    await t.tap(find.textContaining('Areon', findRichText: true).last);
    await _settle(t);
    expect(find.text('1 позиций'), findsOneWidget);

    _validToken = 'new';
    await _openSheetAndSearch(t, _barcode);
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(find.text('Сессия истекла. Войдите снова'), findsOneWidget);

    await _login(t, 'Admin');
    expect(find.byType(LoginScreen), findsNothing);
    expect(find.text('Товар не найден'), findsNothing);
    await t.tap(find.text('Повторить'));
    await _settle(t);
    expect(find.textContaining('Areon', findRichText: true), findsWidgets);
    expect(find.text('1 позиций'), findsOneWidget);
    await _stop(t);
  });

  testWidgets('switching tabs keeps the receipt and the cart', (t) async {
    await _start(t);
    await _openSheetAndSearch(t, _barcode);
    await t.tap(find.textContaining('Areon', findRichText: true).last);
    await _settle(t);

    await t.tap(find.text('Продажи'));
    await _settle(t);
    await t.enterText(find.byType(TextField).first, _barcode);
    await t.testTextInput.receiveAction(TextInputAction.search);
    await _settle(t);
    final cart = find.textContaining(RegExp(r'15.000[.,]00'));
    expect(cart, findsWidgets);

    for (final tab in ['Склад', 'Ассистент', 'Поступление']) {
      await t.tap(find.text(tab));
      await _settle(t);
    }
    expect(find.text('1 позиций'), findsOneWidget);

    await t.tap(find.text('Продажи'));
    await _settle(t);
    expect(cart, findsWidgets);
    await _stop(t);
  });

  testWidgets('a different user does not inherit the receipt', (t) async {
    await _start(t);
    await _openSheetAndSearch(t, _barcode);
    await t.tap(find.textContaining('Areon', findRichText: true).last);
    await _settle(t);
    _validToken = 'new';
    await _openSheetAndSearch(t, _barcode);
    await _login(t, 'Cashier 1');
    expect(find.byType(LoginScreen), findsNothing);
    expect(find.text('1 позиций'), findsNothing);
    expect(t.takeException(), isNull);
    await _stop(t);
  });

  testWidgets('no connection is not reported as a missing product', (t) async {
    await _start(t);
    _offline = true;
    await _openSheetAndSearch(t, _barcode);
    expect(find.text('Нет связи с сервером'), findsOneWidget);
    expect(find.text('Создать новый товар'), findsNothing);
    await _stop(t);
  });

  testWidgets('a product that really is missing can still be created',
      (t) async {
    await _start(t);
    await _openSheetAndSearch(t, '999');
    expect(find.text('Товар не найден'), findsOneWidget);
    expect(find.text('Создать новый товар'), findsOneWidget);
    await _stop(t);
  });
}
