import 'package:material_ui/material_ui.dart';

/// The customer mini app's palette, so both ends of a delivery look related.
const heroGreen = Color(0xFF0D4A36);
const popYellow = Color(0xFFFFCF3F);
const onPop = Color(0xFF2B2100);

ThemeData buildTheme(Brightness brightness) {
  final dark = brightness == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: heroGreen,
    brightness: brightness,
    primary: dark ? const Color(0xFF4FCB98) : const Color(0xFF0F6B4B),
    onPrimary: dark ? const Color(0xFF05261A) : Colors.white,
    surface: dark ? const Color(0xFF16231D) : Colors.white,
    onSurface: dark ? const Color(0xFFE8F2EC) : const Color(0xFF12261D),
    onSurfaceVariant: dark ? const Color(0xFFA3B7AB) : const Color(0xFF52665B),
    outlineVariant: dark ? const Color(0xFF2B3D34) : const Color(0xFFDBE5DD),
    error: dark ? const Color(0xFFFF8A80) : const Color(0xFFC0342B),
  );
  const bold = TextStyle(fontSize: 17, fontWeight: FontWeight.w600);
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(16));
  return ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: dark ? const Color(0xFF0C1511) : const Color(0xFFEDF3EE),
    appBarTheme: const AppBarTheme(
      backgroundColor: heroGreen,
      foregroundColor: Colors.white,
      titleTextStyle: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: Colors.white),
    ),
    // Large targets: couriers use the app one-handed, outdoors, in gloves.
    filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
            minimumSize: const Size(64, 60), textStyle: bold, shape: shape)),
    outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
            minimumSize: const Size(64, 56),
            textStyle: bold,
            shape: shape,
            side: BorderSide(color: scheme.outlineVariant, width: 1.5))),
    textButtonTheme:
        TextButtonThemeData(style: TextButton.styleFrom(minimumSize: const Size(64, 48))),
    cardTheme: CardThemeData(
      color: scheme.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: scheme.surface,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(16)),
      enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: scheme.outlineVariant, width: 1.5)),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: scheme.surface,
      indicatorColor: popYellow,
      iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(
          color: s.contains(WidgetState.selected) ? onPop : scheme.onSurfaceVariant)),
    ),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
  );
}
