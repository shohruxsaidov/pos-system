import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../config/app_theme.dart';
import '../providers/update_provider.dart';
import '../utils/version.dart';

Future<void> _download(BuildContext context, WidgetRef ref) async {
  final opened = await ref.read(updateProvider.notifier).download();
  if (!opened && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Не удалось открыть ссылку на скачивание')));
  }
}

/// Shown above the bottom navigation while a newer version is available.
class UpdateBanner extends ConsumerWidget {
  const UpdateBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final update = ref.watch(updateProvider);
    if (update == null || update.dismissed) return const SizedBox.shrink();
    return Container(
      color: AppColors.bgSurface,
      padding: const EdgeInsets.only(left: 16),
      child: Row(children: [
        const Icon(Icons.system_update, color: AppColors.accent1, size: 20),
        const SizedBox(width: 10),
        Expanded(
          child: Text('Доступна версия ${update.version}',
              style: const TextStyle(color: AppColors.textPrimary, fontSize: 14)),
        ),
        TextButton(
          onPressed: () => _download(context, ref),
          style: TextButton.styleFrom(minimumSize: const Size(64, 56)),
          child: const Text('Скачать'),
        ),
        IconButton(
          tooltip: 'Скрыть',
          constraints: const BoxConstraints(minWidth: 56, minHeight: 56),
          onPressed: ref.read(updateProvider.notifier).dismiss,
          icon: const Icon(Icons.close, color: AppColors.textMuted, size: 20),
        ),
      ]),
    );
  }
}

/// Settings row: the installed version, a manual check, and the download.
class UpdateTile extends ConsumerStatefulWidget {
  const UpdateTile({super.key});

  @override
  ConsumerState<UpdateTile> createState() => _UpdateTileState();
}

class _UpdateTileState extends ConsumerState<UpdateTile> {
  bool _checking = false;
  String? _result;

  Future<void> _check() async {
    setState(() {
      _checking = true;
      _result = null;
    });
    String result;
    try {
      await ref.read(updateProvider.notifier).check();
      result = 'Установлена последняя версия';
    } catch (_) {
      result = 'Не удалось проверить. Нужна связь с сервером и облаком';
    }
    if (!mounted) return;
    setState(() {
      _checking = false;
      _result = result;
    });
  }

  @override
  Widget build(BuildContext context) {
    final update = ref.watch(updateProvider);
    final text = _checking
        ? 'Проверяем…'
        : update != null
            ? 'Доступна версия ${update.version}. Нажмите, чтобы скачать'
            : _result ?? 'Проверить обновления';
    return ListTile(
      enabled: UpdateNotifier.supported && !_checking,
      onTap: update != null ? () => _download(context, ref) : _check,
      tileColor: AppColors.bgSurface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(10),
        side: BorderSide(color: update != null ? AppColors.accent1 : AppColors.borderSubtle),
      ),
      leading: const Icon(Icons.system_update, color: AppColors.accent1),
      title: Text(appVersion.isEmpty ? 'Версия для разработки' : 'Версия $appVersion',
          style: const TextStyle(color: AppColors.textPrimary, fontWeight: FontWeight.w600)),
      subtitle: UpdateNotifier.supported
          ? Text(text,
              style: TextStyle(
                  color: update != null ? AppColors.accent1 : AppColors.textMuted, fontSize: 12))
          : null,
      trailing: update != null ? const Icon(Icons.download, color: AppColors.accent1) : null,
    );
  }
}
