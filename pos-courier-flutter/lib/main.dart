import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'app_state.dart';
import 'screens/home_screen.dart';
import 'screens/login_screen.dart';
import 'theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final state = AppState(onNewOrder: () {
    HapticFeedback.heavyImpact();
    SystemSound.play(SystemSoundType.alert);
  });
  unawaited(state.start());
  runApp(CourierApp(state: state));
}

class CourierApp extends StatefulWidget {
  final AppState state;
  const CourierApp({super.key, required this.state});

  @override
  State<CourierApp> createState() => _CourierAppState();
}

class _CourierAppState extends State<CourierApp> {
  final _navigator = GlobalKey<NavigatorState>();
  late final AppLifecycleListener _lifecycle;
  late bool _signedIn = widget.state.signedIn;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
        onShow: widget.state.resume, onHide: widget.state.pause);
    widget.state.addListener(_closePages);
  }

  /// Signing in or out leaves no page of the other state open.
  void _closePages() {
    if (_signedIn == widget.state.signedIn) return;
    _signedIn = widget.state.signedIn;
    _navigator.currentState?.popUntil((r) => r.isFirst);
  }

  @override
  void dispose() {
    widget.state.removeListener(_closePages);
    _lifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Курьер',
        navigatorKey: _navigator,
        debugShowCheckedModeBanner: false,
        theme: buildTheme(Brightness.light),
        darkTheme: buildTheme(Brightness.dark),
        home: ListenableBuilder(
          listenable: widget.state,
          builder: (_, _) => widget.state.starting
              ? const Scaffold(body: Center(child: CircularProgressIndicator()))
              : widget.state.signedIn
                  ? HomeScreen(state: widget.state)
                  : LoginScreen(state: widget.state),
        ),
      );
}
