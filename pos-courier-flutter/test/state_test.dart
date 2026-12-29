import 'package:flutter_test/flutter_test.dart';
import 'package:pos_courier/api.dart';
import 'package:pos_courier/app_state.dart';
import 'package:pos_courier/format.dart';
import 'package:pos_courier/version.dart';

import 'fakes.dart';

void main() {
  late FakeCloud cloud;
  late AppState state;

  setUp(() async {
    cloud = FakeCloud();
    state = cloud.state;
    await state.signIn('https://cloud.test', 'GOOD');
    await state.refresh();
  });
  tearDown(() => state.dispose());

  test('login links', () {
    expect(parseLoginLink('https://a.uz/courier-login?code=AB'), (server: 'https://a.uz', code: 'AB'));
    expect(parseLoginLink('https://a.uz:8443/pos/courier-login?code=AB')?.server, 'https://a.uz:8443/pos');
    for (final bad in ['', '4780001', 'https://a.uz/?code=1', 'https://a.uz/courier-login', 'ftp://a.uz/courier-login?code=1']) {
      expect(parseLoginLink(bad), isNull, reason: bad);
    }
    expect(normalizeServer(' a.uz/ '), 'https://a.uz');
  });

  test('prices and plurals', () {
    expect(formatPrice(1000000), '1\u00A0000\u00A0000.00');
    expect([1, 2, 5, 11, 21, 112].map((n) => plural(n, 'заказ', 'заказа', 'заказов').split(' ')[1]),
        ['заказ', 'заказа', 'заказов', 'заказов', 'заказ', 'заказов']);
  });

  test('versions are compared as numbers', () {
    expect(isNewer('0.0.10', '0.0.9'), isTrue);
    expect(isNewer('0.1', '0.0.19'), isTrue);
    for (final same in ['0.0.9', '0.0.9.0', '0.0.8']) {
      expect(isNewer(same, '0.0.9'), isFalse, reason: same);
    }
  });

  test('finds an update and says when the check fails', () async {
    final cloud = FakeCloud(version: '0.0.9')..latestVersion = '0.0.10';
    await cloud.state.signIn('https://cloud.test', 'GOOD'); // checks by itself
    await pumpEventQueue();
    expect(cloud.state.updateVersion, '0.0.10');
    cloud.state.dismissUpdate();
    await cloud.state.checkUpdate();
    expect(cloud.state.updateDismissed, isTrue);
    cloud.latestVersion = '0.0.11';
    await cloud.state.checkUpdate();
    expect((cloud.state.updateVersion, cloud.state.updateDismissed), ('0.0.11', false));
    cloud.latestVersion = null;
    await expectLater(cloud.state.checkUpdate(), throwsA(isA<ApiException>()));
    expect((cloud.state.signedIn, cloud.state.updateVersion), (true, '0.0.11'));
    cloud.state.dispose();
  });

  test('stays signed in after a restart', () async {
    final again = AppState(api: Api(), store: state.store);
    await again.start();
    again.pause();
    expect((again.signedIn, again.courierName, again.api.server), (true, 'Бек', 'https://cloud.test'));
    again.dispose();
  });

  test('take, depart, deliver', () async {
    await state.take(state.available!.first);
    expect((state.available!.length, state.mine.single.status), (1, 'packed'));
    await state.depart(state.mine.single);
    expect(state.mine.single.status, 'delivering');
    await state.deliver(state.mine.single, 'cash');
    await state.refresh();
    expect(state.mine, isEmpty);
    expect(state.notices, isEmpty);
    await state.loadToday();
    expect(state.today!.byMethod['cash'], 1037500.5);
  });

  test('an order taken by someone else gives a clear error and leaves the list', () async {
    final order = state.available!.first;
    cloud.available.remove(order.id);
    await expectLater(state.take(order), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'already_taken')));
    await state.refresh();
    expect(state.available!.map((o) => o.id), [2]);
  });

  test('alerts about new orders only, not ones given back', () async {
    expect(cloud.alerts, 0);
    await state.take(state.available!.first);
    await state.release(state.mine.single);
    await state.refresh();
    expect(cloud.alerts, 0);
    cloud.available.add(3);
    await state.refresh();
    expect(cloud.alerts, 1);
  });

  test('says when an order is taken away', () async {
    await state.take(state.available!.first);
    await state.refresh();
    cloud.mine.clear();
    await state.refresh();
    expect(state.notices.single, contains('отменён или передан'));
  });

  test('a delivery saved without an answer is not reported as taken away', () async {
    await state.take(state.available!.first);
    await state.depart(state.mine.single);
    cloud.loseAnswer = true;
    await expectLater(state.deliver(state.mine.single, 'cash'), throwsA(isA<ApiException>()));
    await state.refresh();
    expect(state.mine, isEmpty);
    expect(state.notices.single, contains('изменение сохранено'));
  });

  test('offline keeps the orders; a revoked token signs out', () async {
    await state.take(state.available!.first);
    cloud.down = true;
    await state.refresh();
    expect((state.mine.length, state.connectionError), (1, 'Нет связи с сервером'));
    cloud.down = false;
    await state.refresh();
    expect(state.connectionError, isNull);
    cloud.validToken = false;
    await state.refresh();
    expect((state.signedIn, state.mine.length, await state.store.read()), (false, 0, null));
  });
}
