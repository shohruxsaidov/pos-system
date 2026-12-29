import 'package:material_ui/material_ui.dart';

import '../app_state.dart';
import '../format.dart';
import '../models.dart';
import '../widgets/common.dart';
import 'home_screen.dart' show LineRow;

/// One of the courier's own orders, with its next step at the bottom.
class OrderScreen extends StatefulWidget {
  final AppState state;
  final int orderId;
  const OrderScreen({super.key, required this.state, required this.orderId});

  @override
  State<OrderScreen> createState() => _OrderScreenState();
}

class _OrderScreenState extends State<OrderScreen> {
  bool _busy = false;

  /// Stays on screen while the page closes after the order is done.
  Order? _closing;

  AppState get state => widget.state;

  Future<void> _run(Future<void> Function() action, {String? leaveWith}) async {
    setState(() {
      _busy = true;
      if (leaveWith != null) _closing = state.myOrder(widget.orderId);
    });
    final ok = await attempt(context, action);
    if (!mounted) return;
    if (ok && leaveWith != null) {
      showMessage(context, leaveWith);
      return Navigator.pop(context);
    }
    setState(() {
      _busy = false;
      _closing = null;
    });
  }

  Future<void> _deliver(Order o) async {
    final method = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _PaymentSheet(total: o.total),
    );
    if (method != null && mounted) {
      await _run(() => state.deliver(o, method), leaveWith: 'Заказ ${o.refNo} доставлен');
    }
  }

  Future<void> _release(Order o) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Вернуть заказ?'),
        content: const Text('Его сможет взять другой курьер.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Назад')),
          TextButton(onPressed: () => Navigator.pop(context, true), child: const Text('Вернуть')),
        ],
      ),
    );
    if (sure == true && mounted) {
      await _run(() => state.release(o), leaveWith: 'Заказ возвращён');
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: state,
        builder: (context, _) {
          final o = state.myOrder(widget.orderId) ?? _closing;
          return Scaffold(
            appBar: AppBar(title: Text(o?.refNo ?? 'Заказ')),
            body: o == null
                ? const SingleChildScrollView(
                    child: EmptyState(
                        icon: Icons.info_outline,
                        title: 'Заказа больше нет у вас',
                        text: 'Он доставлен, отменён или передан другому курьеру.'))
                : _details(o),
            bottomNavigationBar: o == null ? null : _actions(o),
          );
        },
      );

  Widget _details(Order o) {
    final scheme = Theme.of(context).colorScheme;
    final hint = TextStyle(fontSize: 15, color: scheme.onSurfaceVariant);
    Widget card(List<Widget> children) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(18),
              child:
                  Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
            ),
          ),
        );
    return ListView(padding: const EdgeInsets.all(14), children: [
      card([
        Align(alignment: Alignment.centerLeft, child: StatusBadge(o.status)),
        const SizedBox(height: 12),
        Text(o.address,
            style: const TextStyle(fontSize: 22, height: 1.25, fontWeight: FontWeight.w700)),
        if (o.comment != null) ...[
          const SizedBox(height: 10),
          Text('Комментарий: ${o.comment}', style: const TextStyle(fontSize: 16, height: 1.35)),
        ],
        const SizedBox(height: 16),
        OutlinedButton.icon(
            onPressed: () => openMap(context, o),
            icon: const Icon(Icons.map_outlined),
            label: const Text('Маршрут')),
      ]),
      card([
        Text(o.customerName ?? '', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600)),
        const SizedBox(height: 12),
        OutlinedButton.icon(
            onPressed: () => callPhone(context, o.phone!),
            icon: const Icon(Icons.phone),
            label: Text(o.phone ?? '')),
      ]),
      card([
        Text('Получить от клиента', style: hint),
        Text(formatPrice(o.total),
            style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800)),
        const Divider(height: 28),
        for (final i in o.items) LineRow('${i.name}\n${i.qty} ${i.unit}', formatPrice(i.subtotal)),
        LineRow('Доставка', formatPrice(o.deliveryFee ?? 0)),
      ]),
    ]);
  }

  Widget _actions(Order o) {
    final next = o.allowedStatuses.firstOrNull;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 8, 14, 12),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (next == 'delivering')
            FilledButton(
                onPressed: _busy ? null : () => _run(() => state.depart(o)),
                child: const Text('Забрал, выезжаю')),
          if (next == 'delivered')
            FilledButton(
                onPressed: _busy ? null : () => _deliver(o), child: const Text('Доставлен')),
          if (next == null)
            const Text('Заказ ещё собирают', textAlign: TextAlign.center, style: TextStyle(fontSize: 16)),
          if (o.status != 'delivering')
            TextButton(
                onPressed: _busy ? null : () => _release(o),
                child: const Text('Вернуть заказ', style: TextStyle(fontSize: 16))),
        ]),
      ),
    );
  }
}

class _PaymentSheet extends StatefulWidget {
  final num total;
  const _PaymentSheet({required this.total});

  @override
  State<_PaymentSheet> createState() => _PaymentSheetState();
}

class _PaymentSheetState extends State<_PaymentSheet> {
  String? _method;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 24, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Как оплатил клиент?', style: TextStyle(fontSize: 17, color: scheme.onSurfaceVariant)),
          Text(formatPrice(widget.total),
              style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w800)),
          const SizedBox(height: 16),
          for (final MapEntry(key: method, value: label) in paymentMethods.entries)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Semantics(
                selected: _method == method,
                child: OutlinedButton(
                  onPressed: () => setState(() => _method = method),
                  style: _method == method
                      ? OutlinedButton.styleFrom(
                          backgroundColor: scheme.primary.withValues(alpha: .13),
                          side: BorderSide(color: scheme.primary, width: 2.5))
                      : null,
                  child: Text(label),
                ),
              ),
            ),
          const SizedBox(height: 6),
          // Can't be undone from the app, so it takes a second tap.
          FilledButton(
              onPressed: _method == null ? null : () => Navigator.pop(context, _method),
              child: const Text('Оплата получена, доставлен')),
        ]),
      ),
    );
  }
}
