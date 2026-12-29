import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pos_courier/main.dart';

import 'fakes.dart';

void main() {
  testWidgets('offers an update and checks by hand', (tester) async {
    tester.view
      ..physicalSize = const Size(320, 568)
      ..devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.5;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearAllTestValues);
    final cloud = FakeCloud(version: '0.0.1')..latestVersion = '0.0.1';
    await cloud.state.start();
    await cloud.state.signIn('https://cloud.test', 'GOOD');
    await tester.pumpWidget(CourierApp(state: cloud.state));
    await tester.pumpAndSettle();
    expect(find.textContaining('Доступна версия'), findsNothing);

    await tester.tap(find.text('Сегодня'));
    await tester.pumpAndSettle();
    final check = find.text('Проверить обновления');
    await tester.scrollUntilVisible(check, 60, scrollable: find.byType(Scrollable).first);
    await tester.pumpAndSettle();
    await tester.tap(check);
    await tester.pumpAndSettle();
    expect(find.text('Установлена последняя версия'), findsOneWidget);

    cloud.latestVersion = '0.0.2';
    await cloud.state.checkUpdate();
    await tester.pumpAndSettle();
    expect(find.text('Доступна версия 0.0.2'), findsOneWidget);
    await tester.tap(find.byTooltip('Закрыть'));
    await tester.pumpAndSettle();
    expect(find.text('Доступна версия 0.0.2'), findsNothing);
    expect(find.text('Скачать версию 0.0.2'), findsOneWidget);
    cloud.state.pause();
  });

  // The smallest phone still in use, with enlarged text.
  for (final scale in [1.0, 1.5]) {
    testWidgets('a courier signs in, takes an order and delivers it (text ×$scale)', (tester) async {
      tester.view
        ..physicalSize = const Size(320, 568)
        ..devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearAllTestValues);

      final cloud = FakeCloud();
      await cloud.state.start();
      await tester.pumpWidget(CourierApp(state: cloud.state));

      Future<void> tap(String text) async {
        final target = find.text(text).hitTestable();
        if (target.evaluate().isEmpty) {
          await tester.dragUntilVisible(
              target, find.byWidgetPredicate((w) => w is ScrollView || w is SingleChildScrollView).last, const Offset(0, -60));
          await tester.pumpAndSettle();
        }
        await tester.tap(target.last);
        await tester.pumpAndSettle();
      }

      await tap('Ввести вручную');
      await tester.enterText(find.byType(TextField).first, 'cloud.test');
      await tester.enterText(find.byType(TextField).last, 'BAD');
      await tap('Войти');
      expect(find.text('Код не подошёл'), findsOneWidget);
      await tester.enterText(find.byType(TextField).last, 'GOOD');
      await tap('Войти');
      expect(find.text('У вас нет заказов'), findsOneWidget);

      await tap('Доступные');
      await tap('Взять заказ');
      expect(find.text('Можно забирать'), findsOneWidget);
      await tester.tap(find.textContaining('ул. Навои').first);
      await tester.pumpAndSettle();
      await tap('Забрал, выезжаю');
      await tap('Доставлен');
      await tap('Humo');
      await tap('Оплата получена, доставлен');
      expect(cloud.delivered.single.$2, 'humo');
      expect(find.text('У вас нет заказов'), findsOneWidget);
      await tap('Сегодня');
      expect(find.text('1 заказ'), findsOneWidget);

      cloud.validToken = false;
      await cloud.state.refresh();
      await tester.pumpAndSettle();
      expect(find.text('Вход для курьера'), findsOneWidget);
      cloud.state.pause();
    });
  }
}
