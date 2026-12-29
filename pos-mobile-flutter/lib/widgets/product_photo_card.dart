import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../config/api_config.dart';
import '../config/app_theme.dart';
import '../services/api_service.dart';

/// Shows the product's photo and lets staff take, choose or remove it.
class ProductPhotoCard extends StatefulWidget {
  final int productId;
  final String? imageUrl;
  final ValueChanged<String> onChanged;

  const ProductPhotoCard({
    super.key,
    required this.productId,
    required this.imageUrl,
    required this.onChanged,
  });

  @override
  State<ProductPhotoCard> createState() => _ProductPhotoCardState();
}

class _ProductPhotoCardState extends State<ProductPhotoCard> {
  bool _busy = false;
  String? _error;

  bool get _hasPhoto => widget.imageUrl?.isNotEmpty ?? false;

  /// Uploaded photos are stored as a path on the backend.
  String get _src => widget.imageUrl!.startsWith('/')
      ? ApiConfig.endpoint(widget.imageUrl!)
      : widget.imageUrl!;

  Future<void> _run(Future<String?> Function() newUrl) async {
    if (_busy) return;
    setState(() { _busy = true; _error = null; });
    try {
      final url = await newUrl();
      if (url != null) {
        await apiService.put('/api/products/${widget.productId}',
            data: {'image_url': url});
        if (mounted) widget.onChanged(url);
      }
    } on ApiException catch (e) {
      _error = e.message;
    } catch (_) {
      _error = 'Не удалось сохранить фото. Проверьте доступ к камере и связь';
    }
    if (mounted) setState(() => _busy = false);
  }

  void _pick(ImageSource source) => _run(() async {
        // Shrunk here: camera files are many megabytes.
        final file = await ImagePicker().pickImage(
            source: source, maxWidth: 1000, maxHeight: 1000, imageQuality: 85);
        if (file == null) return null;
        final res = await apiService.uploadFile(
            '/api/products/image', await file.readAsBytes());
        return res.data['image_url'] as String;
      });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.bgSurface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.borderSubtle),
      ),
      child: Row(
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: Container(
              width: 112,
              height: 112,
              color: AppColors.bgBase,
              child: _busy
                  ? const Center(
                      child: CircularProgressIndicator(color: AppColors.accent1))
                  : _hasPhoto
                      ? Image.network(_src,
                          fit: BoxFit.cover,
                          errorBuilder: (_, _, _) => const Icon(
                              Icons.broken_image_outlined,
                              color: AppColors.textMuted, size: 36))
                      : const Icon(Icons.image_outlined,
                          color: AppColors.textMuted, size: 36),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                FilledButton.icon(
                  onPressed: _busy ? null : () => _pick(ImageSource.camera),
                  icon: const Icon(Icons.photo_camera_outlined),
                  label: const Text('Снять фото'),
                  style: FilledButton.styleFrom(
                      backgroundColor: AppColors.accent1,
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(48)),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: _busy ? null : () => _pick(ImageSource.gallery),
                        style: OutlinedButton.styleFrom(
                            foregroundColor: AppColors.textPrimary,
                            minimumSize: const Size.fromHeight(48)),
                        child: const Text('Из галереи'),
                      ),
                    ),
                    if (_hasPhoto)
                      IconButton(
                        tooltip: 'Удалить фото',
                        onPressed: _busy ? null : () => _run(() async => ''),
                        icon: const Icon(Icons.delete_outline,
                            color: AppColors.danger),
                      ),
                  ],
                ),
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(_error!,
                        style: const TextStyle(
                            color: AppColors.danger, fontSize: 12)),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
