import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// [message] is ready to show. [code] is stable; `network` means no answer.
class ApiException implements Exception {
  final String code, message;
  const ApiException(this.code, this.message);

  @override
  String toString() => message;
}

class Api {
  final http.Client _client;
  String server = '';
  String? token;

  Api([http.Client? client]) : _client = client ?? http.Client();

  Future<dynamic> get(String path) => _send('GET', path);
  Future<dynamic> post(String path, [Map<String, dynamic>? body]) =>
      _send('POST', path, body ?? const {});

  /// The newest published version of this app. Public, so no token is sent.
  Future<String> latestVersion() async {
    try {
      final res = await _client
          .get(Uri.parse('$server/apps/courier/latest'))
          .timeout(const Duration(seconds: 15));
      if (res.statusCode == 200) return jsonDecode(res.body)['version'] as String;
    } catch (_) {
      // Reported below
    }
    throw const ApiException('network', 'Не удалось проверить обновления');
  }

  /// The browser downloads the newest APK from here.
  Uri get downloadUrl => Uri.parse('$server/apps/courier.apk');

  Future<dynamic> _send(String method, String path, [Object? body]) async {
    final http.Response res;
    final dynamic data;
    try {
      final req = http.Request(method, Uri.parse('$server/api/delivery/courier$path'))
        ..followRedirects = false; // the token must not follow one elsewhere
      if (token != null) req.headers['Authorization'] = 'Bearer $token';
      if (body != null) {
        req.headers['Content-Type'] = 'application/json';
        req.body = jsonEncode(body);
      }
      res = await _client
          .send(req)
          .then(http.Response.fromStream)
          .timeout(const Duration(seconds: 15));
      data = jsonDecode(utf8.decode(res.bodyBytes));
    } catch (_) {
      throw const ApiException('network', 'Нет связи с сервером');
    }
    if (res.statusCode == 200) return data;
    final fields = data is Map ? data : const {};
    throw ApiException(fields['code'] ?? 'server_error',
        fields['error'] ?? 'Сервер ответил ошибкой ${res.statusCode}');
  }
}

/// Reads the QR code from the manager's screen: `<server>/courier-login?code=…`
({String server, String code})? parseLoginLink(String raw) {
  const path = '/courier-login';
  final uri = Uri.tryParse(raw.trim());
  // Uri.origin throws for anything else, and a QR code can hold anything.
  if (uri == null || !(uri.isScheme('https') || uri.isScheme('http')) || uri.host.isEmpty) {
    return null;
  }
  final code = uri.queryParameters['code'];
  if (code == null || code.isEmpty || !uri.path.endsWith(path)) {
    return null;
  }
  final server = normalizeServer(
      '${uri.origin}${uri.path.substring(0, uri.path.length - path.length)}');
  return server == null ? null : (server: server, code: code);
}

/// Returns a clean https address, or null. Plain http only in debug builds.
String? normalizeServer(String raw) {
  var s = raw.trim().replaceAll(RegExp(r'/+$'), '');
  if (s.isEmpty) return null;
  if (!s.contains('://')) s = 'https://$s';
  final uri = Uri.tryParse(s);
  if (uri == null || uri.host.isEmpty || uri.hasQuery || uri.hasFragment) return null;
  if (uri.scheme != 'https' && !(kDebugMode && uri.scheme == 'http')) return null;
  return s;
}
