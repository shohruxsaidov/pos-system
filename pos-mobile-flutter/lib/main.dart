import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'config/api_config.dart';
import 'config/cloud_config.dart';
import 'config/app_theme.dart';
import 'config/router.dart';
import 'providers/auth_provider.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Lock to portrait
  await SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);

  // Load saved API configs
  await ApiConfig.load();
  await CloudConfig.load();

  runApp(const ProviderScope(child: PosApp()));
}

class PosApp extends ConsumerWidget {
  const PosApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = buildRouter(ref);

    // Push rather than redirect, so unfinished work underneath is kept.
    ref.listen<AuthState>(authProvider, (prev, next) {
      if (!next.expired || (prev?.expired ?? false)) return;
      final matches = router.routerDelegate.currentConfiguration;
      if (matches.isNotEmpty && matches.last.matchedLocation == '/login') return;
      router.push('/login');
    });

    return MaterialApp.router(
      title: 'POS Мобайл',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.dark,
      routerConfig: router,
    );
  }
}
