/// 1 000 000.00 — non-breaking spaces, never a currency symbol.
String formatPrice(num n) {
  final [int_, dec] = n.toStringAsFixed(2).split('.');
  final grouped = int_.replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => '\u00A0');
  return '$grouped.$dec';
}

String formatTime(DateTime utc) {
  final t = utc.toLocal();
  return '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
}

/// Russian plural: 1 товар, 2 товара, 5 товаров.
String plural(int n, String one, String few, String many) {
  final d = n % 10, h = n % 100;
  final word = d == 1 && h != 11
      ? one
      : d >= 2 && d <= 4 && (h < 12 || h > 14)
          ? few
          : many;
  return '$n $word';
}
