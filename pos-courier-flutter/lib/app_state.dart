import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'api.dart';
import 'models.dart';
import 'version.dart';

/// Where the sign-in is kept between launches.
class SessionStore {
  static const _key = 'session';
  final _storage = const FlutterSecureStorage();

  Future<String?> read() => _storage.read(key: _key);
  Future<void> write(String value) => _storage.write(key: _key, value: value);
  Future<void> clear() => _storage.delete(key: _key);
}

class AppState extends ChangeNotifier {
  static const pollEvery = Duration(seconds: 10);
  static const checkUpdateEvery = Duration(hours: 1);

  final Api api;
  final SessionStore store;

  /// Called when a new order can be taken.
  final VoidCallback? onNewOrder;

  /// The installed version; empty in development builds.
  final String version;

  AppState({Api? api, SessionStore? store, this.onNewOrder, this.version = appVersion})
      : api = api ?? Api(),
        store = store ?? SessionStore();

  bool starting = true;
  bool get signedIn => api.token != null;
  String courierName = '';
  String storeName = '';

  /// Shown on the sign-in screen after a forced sign-out.
  String? signOutReason;

  /// Null until loaded once.
  List<Order>? available;
  List<Order> mine = const [];
  Day? today;

  /// Why the last refresh failed; the lists keep the last known orders.
  String? connectionError;

  /// Orders that left the courier without their doing.
  final List<String> notices = [];

  /// Orders whose last change got no answer: it may have been saved.
  final _unsure = <int>{};

  /// A newer version to download, if there is one.
  String? updateVersion;
  bool updateDismissed = false;
  DateTime? _updateChecked;

  /// APKs can only be installed on Android.
  bool get canUpdate => version.isNotEmpty && defaultTargetPlatform == TargetPlatform.android;

  Timer? _timer;
  int _request = 0;
  bool _acting = false;

  Order? myOrder(int id) => mine.where((o) => o.id == id).firstOrNull;

  // ── Session ────────────────────────────────────────────────────

  Future<void> start() async {
    try {
      final saved = await store.read();
      if (saved != null) {
        final s = jsonDecode(saved) as Map<String, dynamic>;
        api.server = s['server'];
        courierName = s['courier'];
        storeName = s['store'];
        api.token = s['token'];
      }
    } catch (_) {
      api.token = null; // unreadable, for example restored from a backup
    }
    starting = false;
    notifyListeners();
    resume();
  }

  Future<void> signIn(String server, String code) async {
    api
      ..server = server
      ..token = null;
    final data = await api.post('/login', {'code': code});
    courierName = data['courier']['name'];
    storeName = data['store_name'] ?? '';
    signOutReason = null;
    await store.write(jsonEncode({
      'server': server,
      'token': data['token'],
      'courier': courierName,
      'store': storeName,
    }));
    api.token = data['token'];
    notifyListeners();
    resume();
  }

  Future<void> signOut() async {
    await api.post('/logout').catchError((_) {}); // offline: at least here
    await _endSession();
  }

  Future<void> _endSession([String? reason]) async {
    pause();
    api.token = null;
    available = null;
    mine = const [];
    today = null;
    connectionError = null;
    notices.clear();
    _unsure.clear();
    signOutReason = reason;
    notifyListeners();
    await store.clear();
  }

  // ── Refreshing ─────────────────────────────────────────────────

  /// Polls only while the app is on screen.
  void resume() {
    if (!signedIn) return;
    _timer?.cancel();
    _timer = Timer.periodic(pollEvery, (_) => refresh());
    refresh();
  }

  void pause() {
    _timer?.cancel();
    _timer = null;
    _request++; // ignore an answer still on its way
  }

  Future<void> refresh() async {
    if (!signedIn || _acting) return;
    _checkUpdateIfDue();
    final request = ++_request;
    try {
      final data = await api.get('/orders');
      if (request != _request) return;
      _apply(
        [for (final o in data['available']) Order.fromJson(o)],
        [for (final o in data['mine']) Order.fromJson(o)],
      );
      connectionError = null;
    } on ApiException catch (e) {
      if (request != _request) return;
      if (e.code == 'unauthorized') {
        return _endSession('Вы вышли из аккаунта. Попросите новый код у менеджера');
      }
      connectionError = e.message;
    }
    notifyListeners();
  }

  void _apply(List<Order> newAvailable, List<Order> newMine) {
    final kept = {for (final o in newMine) o.id};
    for (final o in mine) {
      if (!kept.contains(o.id)) {
        notices.add(_unsure.contains(o.id)
            ? 'Заказ ${o.refNo}: связь прерывалась, но изменение сохранено'
            : 'Заказ ${o.refNo} отменён или передан другому курьеру');
      }
    }
    final known = available == null ? null : {for (final o in available!) o.id};
    final returned = {for (final o in mine) o.id};
    if (known != null &&
        newAvailable.any((o) => !known.contains(o.id) && !returned.contains(o.id))) {
      onNewOrder?.call();
    }
    _unsure.clear();
    available = newAvailable;
    mine = newMine;
  }

  Future<void> loadToday() async {
    try {
      today = Day.fromJson(await api.get('/today'));
      notifyListeners();
    } on ApiException catch (e) {
      if (e.code == 'unauthorized') return refresh(); // signs out
      rethrow;
    }
  }

  void dismissNotices() {
    notices.clear();
    notifyListeners();
  }

  // ── Updates ────────────────────────────────────────────────────

  void _checkUpdateIfDue() {
    final last = _updateChecked;
    if (!canUpdate || last != null && DateTime.now().difference(last) < checkUpdateEvery) return;
    _updateChecked = DateTime.now(); // a failed check waits for the next one too
    unawaited(checkUpdate().catchError((_) {}));
  }

  Future<void> checkUpdate() async {
    final latest = await api.latestVersion();
    final next = isNewer(latest, version) ? latest : null;
    if (next == updateVersion) return;
    updateVersion = next;
    updateDismissed = false;
    notifyListeners();
  }

  void dismissUpdate() {
    updateDismissed = true;
    notifyListeners();
  }

  // ── Actions ────────────────────────────────────────────────────

  Future<void> take(Order o) => _act(o, 'take', null, (data) {
        available = [...?available?.where((x) => x.id != o.id)];
        mine = [...mine.where((x) => x.id != o.id), Order.fromJson(data)];
      });

  Future<void> release(Order o) => _act(o, 'release', null, (_) {
        available = [...?available, o]; // known already, so no new-order signal
        mine = [...mine.where((x) => x.id != o.id)];
      });

  Future<void> depart(Order o) =>
      _act(o, 'status', {'status': 'delivering'}, (data) {
        mine = [for (final x in mine) x.id == o.id ? Order.fromJson(data) : x];
      });

  Future<void> deliver(Order o, String method) =>
      _act(o, 'status', {'status': 'delivered', 'payment_method': method}, (_) {
        mine = [...mine.where((x) => x.id != o.id)];
      });

  /// Applies the result at once, then refreshes. Polling waits meanwhile, so an
  /// older answer can't undo what the courier just did.
  Future<void> _act(
      Order o, String action, Map<String, dynamic>? body, void Function(dynamic) done) async {
    if (_acting) throw const ApiException('busy', 'Подождите, предыдущее действие ещё сохраняется');
    _acting = true;
    _request++;
    try {
      done(await api.post('/orders/${o.id}/$action', body));
      notifyListeners();
    } on ApiException catch (e) {
      if (e.code == 'network') _unsure.add(o.id);
      rethrow;
    } finally {
      _acting = false;
      unawaited(refresh());
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }
}
