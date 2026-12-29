import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/api_service.dart';
import '../utils/version.dart';

/// A newer APK in pos-cloud. [dismissed] hides only the banner.
class AppUpdate {
  final String version, url;
  final bool dismissed;
  const AppUpdate(this.version, this.url, {this.dismissed = false});
}

/// Looks for a newer version when the main screen opens and then every hour.
/// Null means none is known.
class UpdateNotifier extends Notifier<AppUpdate?> {
  /// APKs can only be installed on Android.
  static bool get supported =>
      appVersion.isNotEmpty && defaultTargetPlatform == TargetPlatform.android;

  @override
  AppUpdate? build() {
    if (supported) {
      final timer = Timer.periodic(const Duration(hours: 1), (_) => _checkQuietly());
      ref.onDispose(timer.cancel);
      Future.microtask(_checkQuietly);
    }
    return null;
  }

  /// Without the cloud there is nothing to report; the next check may work.
  Future<void> _checkQuietly() => check().catchError((_) {});

  Future<void> check() async {
    final res = await apiService.get('/api/delivery/apps');
    if (!ref.mounted) return;
    final app = (res.data as List).where((a) => a['id'] == 'admin-pos').firstOrNull;
    if (app == null || !isNewer(app['version'], appVersion)) {
      state = null;
    } else if (state?.version != app['version']) {
      state = AppUpdate(app['version'], app['url']);
    }
  }

  void dismiss() {
    final update = state;
    if (update != null) state = AppUpdate(update.version, update.url, dismissed: true);
  }

  /// Opens the browser, which downloads the APK. False if nothing opened.
  Future<bool> download() async {
    try {
      return await launchUrl(Uri.parse(state!.url), mode: LaunchMode.externalApplication);
    } catch (_) {
      return false;
    }
  }
}

final updateProvider = NotifierProvider<UpdateNotifier, AppUpdate?>(UpdateNotifier.new);
