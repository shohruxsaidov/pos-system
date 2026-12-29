/// Set by build.sh from version.txt. Empty in development builds, which don't
/// look for updates.
const appVersion = String.fromEnvironment('APP_VERSION');

/// True when [latest] is a higher version than [current]: 0.0.10 > 0.0.9.
bool isNewer(String latest, String current) {
  List<int> parts(String v) => [for (final p in v.split('.')) int.tryParse(p) ?? 0];
  final a = parts(latest), b = parts(current);
  for (var i = 0; i < a.length || i < b.length; i++) {
    final diff = (i < a.length ? a[i] : 0) - (i < b.length ? b[i] : 0);
    if (diff != 0) return diff > 0;
  }
  return false;
}
