import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../config/app_theme.dart';
import '../models/delivery_order.dart';
import '../screens/delivery_screen.dart' show DeliveryStatusBadge;
import '../services/api_service.dart';
import '../utils/format.dart';
import 'bottom_numpad.dart';

const _actions = {
  'confirmed': 'Подтвердить',
  'packed': 'Собран',
  'delivering': 'Передан в доставку',
  'delivered': 'Доставлен',
  'cancelled': 'Отменить заказ',
};

const _paymentMethods = {
  'cash': 'Наличные',
  'uzcard': 'Uzcard',
  'humo': 'Humo',
};

/// Order details with the status buttons the backend allows for this user.
class DeliveryOrderSheet extends StatefulWidget {
  final int orderId;
  const DeliveryOrderSheet({super.key, required this.orderId});

  @override
  State<DeliveryOrderSheet> createState() => _DeliveryOrderSheetState();
}

class _DeliveryOrderSheetState extends State<DeliveryOrderSheet> {
  DeliveryOrder? _order;
  String? _error;
  bool _saving = false;

  String get _path => '/api/delivery/orders/${widget.orderId}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await apiService.get(_path);
      if (mounted) setState(() => _order = DeliveryOrder.fromJson(res.data));
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    }
  }

  String _message(Object e) =>
      e is ApiException ? e.message : 'Нет связи с сервером';

  Future<void> _change(String status) async {
    final order = _order!;
    final data = <String, dynamic>{'status': status};

    if (order.status == 'created' && status != 'cancelled') {
      final raw = await BottomNumPad.show(context,
          title: 'Стоимость доставки (0 — бесплатно)');
      if (raw == null || !mounted) return;
      final fee = double.tryParse(raw);
      if (fee == null) {
        // The numpad shows 0 while empty; free delivery must be typed.
        setState(() => _error = 'Введите стоимость доставки. 0 — бесплатно');
        return;
      }
      data['delivery_fee'] = fee;
    }
    if (status == 'delivered') {
      final method = await _pickPayment(
          order.subtotal + (data['delivery_fee'] ?? order.deliveryFee ?? 0));
      if (method == null || !mounted) return;
      data['payment_method'] = method;
    }
    if (status == 'cancelled') {
      if (await _confirmCancel() != true || !mounted) return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final res = await apiService.post('$_path/status', data: data);
      if (!mounted) return;
      setState(() => _order = DeliveryOrder.fromJson(res.data));
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = _message(e));
      await _load(); // someone else may have changed the order
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<String?> _pickPayment(num total) => showDialog<String>(
        context: context,
        builder: (context) => SimpleDialog(
          title: Text('Оплата ${formatPrice(total)}'),
          children: [
            for (final m in _paymentMethods.entries)
              SimpleDialogOption(
                padding:
                    const EdgeInsets.symmetric(horizontal: 24, vertical: 16),
                onPressed: () => Navigator.pop(context, m.key),
                child: Text(m.value, style: const TextStyle(fontSize: 16)),
              ),
          ],
        ),
      );

  Future<bool?> _confirmCancel() => showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Отменить заказ?'),
          content: const Text('Вернуть заказ в работу будет нельзя.'),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: const Text('Назад')),
            TextButton(
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Отменить заказ',
                    style: TextStyle(color: AppColors.danger))),
          ],
        ),
      );

  Future<void> _launch(Uri uri) async {
    var opened = false;
    try {
      opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      // No app can open the link; reported below
    }
    if (!opened && mounted) {
      setState(() => _error = 'Не удалось открыть приложение');
    }
  }

  @override
  Widget build(BuildContext context) {
    final order = _order;
    return Padding(
      padding: EdgeInsets.fromLTRB(
          20, 20, 20, MediaQuery.of(context).viewPadding.bottom + 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (order == null && _error == null)
            const Padding(
              padding: EdgeInsets.all(40),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (order != null)
            Flexible(child: SingleChildScrollView(child: _details(order))),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(_error!,
                  style: const TextStyle(color: AppColors.danger)),
            ),
          if (order != null && order.allowedStatuses.isNotEmpty)
            _buttons(order),
        ],
      ),
    );
  }

  Widget _details(DeliveryOrder o) {
    const secondary = TextStyle(color: AppColors.textSecondary, fontSize: 13);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(o.refNo,
                  style: const TextStyle(
                      color: AppColors.textPrimary,
                      fontSize: 17,
                      fontWeight: FontWeight.w700)),
            ),
            DeliveryStatusBadge(o.status),
          ],
        ),
        const SizedBox(height: 14),
        Text(o.customerName,
            style: const TextStyle(
                color: AppColors.textPrimary, fontWeight: FontWeight.w600)),
        Text(o.address, style: const TextStyle(color: AppColors.textPrimary)),
        if (o.comment != null)
          Text(o.comment!, style: const TextStyle(color: AppColors.warning)),
        if (o.cancelReason != null)
          Text('Причина отмены: ${o.cancelReason}',
              style: const TextStyle(color: AppColors.danger)),
        Wrap(
          spacing: 8,
          children: [
            TextButton.icon(
              onPressed: () => _launch(Uri(scheme: 'tel', path: o.phone)),
              icon: const Icon(Icons.phone, size: 18),
              label: Text(o.phone),
            ),
            if (o.lat != null && o.lng != null)
              TextButton.icon(
                onPressed: () => _launch(Uri.https(
                    'maps.google.com', '/', {'q': '${o.lat},${o.lng}'})),
                icon: const Icon(Icons.place, size: 18),
                label: const Text('На карте'),
              ),
          ],
        ),
        const Divider(),
        for (final i in o.items)
          _line(i.name, formatPrice(i.subtotal),
              sub: '${formatQty(i.qty)} ${i.unit} × ${formatPrice(i.unitPrice)}'),
        const Divider(),
        _line('Товары', formatPrice(o.subtotal), style: secondary),
        _line('Доставка',
            o.deliveryFee == null ? 'не указана' : formatPrice(o.deliveryFee!),
            style: secondary),
        _line('Итого', formatPrice(o.total),
            style: const TextStyle(
                color: AppColors.textPrimary,
                fontSize: 17,
                fontWeight: FontWeight.w700)),
      ],
    );
  }

  Widget _line(String label, String value, {String? sub, TextStyle? style}) {
    final textStyle = style ?? const TextStyle(color: AppColors.textPrimary);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: textStyle),
                if (sub != null)
                  Text(sub,
                      style: const TextStyle(
                          color: AppColors.textSecondary, fontSize: 12)),
              ],
            ),
          ),
          const SizedBox(width: 12),
          Text(value, style: textStyle),
        ],
      ),
    );
  }

  Widget _buttons(DeliveryOrder o) {
    final forward = o.allowedStatuses.where((s) => s != 'cancelled').toList();
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (forward.isNotEmpty)
            ElevatedButton(
              onPressed: _saving ? null : () => _change(forward.first),
              child: Text(_actions[forward.first]!),
            ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final s in o.allowedStatuses.where(
                  (s) => forward.isEmpty || s != forward.first))
                OutlinedButton(
                  onPressed: _saving ? null : () => _change(s),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 48),
                    foregroundColor: s == 'cancelled'
                        ? AppColors.danger
                        : AppColors.textPrimary,
                    side: const BorderSide(color: AppColors.borderDefault),
                  ),
                  child: Text(_actions[s]!),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
