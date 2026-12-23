import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../services/api_service.dart';

class ConnectivityNotifier extends Notifier<bool> {
  bool _disposed = false;

  @override
  bool build() {
    _disposed = false;
    ref.onDispose(() => _disposed = true);
    _probe();
    final timer = Timer.periodic(const Duration(seconds: 5), (_) => _probe());
    ref.onDispose(timer.cancel);
    return true;
  }

  Future<void> _probe() async {
    final online = await apiService.checkHealth();
    if (_disposed) return;
    state = online;
  }

  Future<void> probe() => _probe();
}

final connectivityProvider =
    NotifierProvider<ConnectivityNotifier, bool>(ConnectivityNotifier.new);
