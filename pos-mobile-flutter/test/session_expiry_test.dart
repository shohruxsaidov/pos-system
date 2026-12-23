import 'dart:convert';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_mobile_flutter/config/api_config.dart';
import 'package:pos_mobile_flutter/providers/auth_provider.dart';
import 'package:pos_mobile_flutter/services/api_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  late HttpServer server;
  late ProviderContainer container;
  late String serverError;

  setUp(() async {
    SharedPreferences.setMockInitialValues({
      'pos_token': 'old',
      'pos_user': jsonEncode({'id': 1, 'name': 'Admin', 'role': 'admin'}),
    });
    server = await HttpServer.bind('127.0.0.1', 0);
    server.listen((req) async {
      final res = req.response..headers.contentType = ContentType.json;
      res.statusCode = 401;
      res.write(jsonEncode({'error': serverError}));
      await res.close();
    });
    await ApiConfig.save('http://127.0.0.1:${server.port}');
    container = ProviderContainer();
    container.read(authProvider);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(container.read(authProvider).isLoggedIn, isTrue);
  });

  tearDown(() async {
    container.dispose();
    apiService.setToken(null);
    await server.close(force: true);
  });

  test('a rejected token marks the session expired but keeps the user',
      () async {
    serverError = 'Unauthorized';
    await expectLater(
        apiService.get('/api/products'), throwsA(isA<ApiException>()));
    expect(container.read(authProvider).expired, isTrue);
    expect(container.read(authProvider).user?.id, 1);
  });

  test('a wrong PIN does not expire the session', () async {
    serverError = 'Invalid PIN';
    await expectLater(
        apiService.post('/api/auth/login'), throwsA(isA<ApiException>()));
    expect(container.read(authProvider).expired, isFalse);
  });

  test('a late reply to the previous token is ignored', () async {
    serverError = 'Unauthorized';
    final pending = apiService.get('/api/products');
    apiService.setToken('new');
    await expectLater(pending, throwsA(isA<ApiException>()));
    expect(container.read(authProvider).expired, isFalse);
  });
}
