import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../models.dart';
import '../theme.dart';

void showMessage(BuildContext context, Object message) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text('$message', style: const TextStyle(fontSize: 16))));
}

/// Runs an order action and shows its error, if any. True when it worked.
Future<bool> attempt(BuildContext context, Future<void> Function() action) async {
  try {
    await action();
    return true;
  } catch (e) {
    if (context.mounted) showMessage(context, e);
    return false;
  }
}

Future<void> _launch(BuildContext context, List<Uri> options) async {
  for (final uri in options) {
    try {
      if (await launchUrl(uri, mode: LaunchMode.externalApplication)) return;
    } catch (_) {
      // Nothing opens this kind of link; try the next one.
    }
  }
  if (context.mounted) showMessage(context, 'Не удалось открыть приложение');
}

/// The browser downloads the file; Android then offers to install it.
Future<void> downloadUpdate(BuildContext context, Uri url) => _launch(context, [url]);

Future<void> callPhone(BuildContext context, String phone) =>
    _launch(context, [Uri(scheme: 'tel', path: phone)]);

/// On Android `geo:` lets the courier pick their own maps app.
Future<void> openMap(BuildContext context, Order o) {
  final target = o.lat != null && o.lng != null ? '${o.lat},${o.lng}' : o.address;
  final point = o.lat != null && o.lng != null ? target : '0,0';
  return _launch(context, [
    if (defaultTargetPlatform == TargetPlatform.android)
      Uri.parse('geo:$point?q=${Uri.encodeComponent(target)}'),
    if (defaultTargetPlatform == TargetPlatform.iOS)
      Uri.https('maps.apple.com', '/', {'daddr': target}),
    Uri.https('www.google.com', '/maps/dir/', {'api': '1', 'destination': target}),
  ]);
}

class StatusBadge extends StatelessWidget {
  final String status;
  const StatusBadge(this.status, {super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final moving = status == 'delivering';
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: moving ? popYellow : scheme.primary.withValues(alpha: .13),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Text(statusLabels[status] ?? status,
          style: TextStyle(
              fontWeight: FontWeight.w600, color: moving ? onPop : scheme.primary)),
    );
  }
}

class EmptyState extends StatelessWidget {
  final IconData icon;
  final String title, text;
  const EmptyState({super.key, required this.icon, required this.title, required this.text});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 88, 24, 24),
      child: Column(children: [
        Container(
          width: 80,
          height: 80,
          decoration: BoxDecoration(color: popYellow, borderRadius: BorderRadius.circular(26)),
          child: Icon(icon, size: 38, color: onPop),
        ),
        const SizedBox(height: 20),
        Text(title,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        Text(text,
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 16, color: scheme.onSurfaceVariant)),
      ]),
    );
  }
}
