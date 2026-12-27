import 'dart:async';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../config/app_theme.dart';
import '../models/delivery_order.dart';
import '../services/api_service.dart';
import '../utils/format.dart';
import '../widgets/delivery_order_sheet.dart';

const deliveryStatusLabels = {
  'created': 'Новый',
  'confirmed': 'Подтверждён',
  'packed': 'Собран',
  'delivering': 'В пути',
  'delivered': 'Доставлен',
  'cancelled': 'Отменён',
};

const _filters = {
  'active': 'Активные',
  ...deliveryStatusLabels,
};

(Color, Color) deliveryStatusColors(String status) => switch (status) {
      'created' => (AppColors.warning, AppColors.warningBg),
      'delivered' => (AppColors.success, AppColors.successBg),
      'cancelled' => (AppColors.danger, AppColors.dangerBg),
      _ => (AppColors.textAccent, AppColors.accentGlow),
    };

class DeliveryStatusBadge extends StatelessWidget {
  final String status;
  const DeliveryStatusBadge(this.status, {super.key});

  @override
  Widget build(BuildContext context) {
    final (fg, bg) = deliveryStatusColors(status);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration:
          BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
      child: Text(
        deliveryStatusLabels[status] ?? status,
        style:
            TextStyle(color: fg, fontSize: 12, fontWeight: FontWeight.w600),
      ),
    );
  }
}

class DeliveryScreen extends StatefulWidget {
  const DeliveryScreen({super.key});

  @override
  State<DeliveryScreen> createState() => _DeliveryScreenState();
}

class _DeliveryScreenState extends State<DeliveryScreen> {
  static final _timeFmt = DateFormat('dd.MM HH:mm');

  String _filter = 'active';
  List<DeliveryOrder>? _orders;
  String? _error;
  Timer? _timer;
  int _loadId = 0;

  @override
  void initState() {
    super.initState();
    _load();
    // The tab is disposed when it is left, so this polls only while visible.
    _timer = Timer.periodic(const Duration(seconds: 15), (_) => _load());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final id = ++_loadId;
    try {
      final res = await apiService.get('/api/delivery/orders',
          queryParams: {'status': _filter, 'limit': 100});
      if (!mounted || id != _loadId) return;
      setState(() {
        _orders = (res.data['data'] as List)
            .map((o) => DeliveryOrder.fromJson(o as Map<String, dynamic>))
            .toList();
        _error = null;
      });
    } catch (_) {
      if (!mounted || id != _loadId) return;
      setState(() => _error = 'Ошибка загрузки заказов');
    }
  }

  void _setFilter(String value) {
    setState(() {
      _filter = value;
      _orders = null;
    });
    _load();
  }

  Future<void> _open(DeliveryOrder order) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => DeliveryOrderSheet(orderId: order.id),
    );
    if (mounted) _load();
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 16, 16, 8),
            child: Text(
              'Доставка',
              style: TextStyle(
                  color: AppColors.textPrimary,
                  fontSize: 22,
                  fontWeight: FontWeight.w800),
            ),
          ),
          SizedBox(
            height: 48,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              children: [
                for (final f in _filters.entries)
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(f.value),
                      selected: _filter == f.key,
                      showCheckmark: false,
                      onSelected: (_) => _setFilter(f.key),
                    ),
                  ),
              ],
            ),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: Text(_error!,
                  style: const TextStyle(color: AppColors.danger)),
            ),
          Expanded(
            child: RefreshIndicator(onRefresh: _load, child: _buildList()),
          ),
        ],
      ),
    );
  }

  Widget _buildList() {
    final orders = _orders;
    if (orders == null && _error == null) {
      return const Center(child: CircularProgressIndicator());
    }
    if (orders == null || orders.isEmpty) {
      // A list, so that pull-to-refresh works here too.
      return ListView(children: [
        if (orders != null)
          const Padding(
            padding: EdgeInsets.only(top: 80),
            child: Center(
              child: Text('Заказов нет',
                  style: TextStyle(color: AppColors.textSecondary)),
            ),
          ),
      ]);
    }
    return ListView.separated(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      itemCount: orders.length,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (_, i) => _buildCard(orders[i]),
    );
  }

  Widget _buildCard(DeliveryOrder o) {
    return Material(
      color: AppColors.bgSurface,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: () => _open(o),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(o.refNo,
                        style: const TextStyle(
                            color: AppColors.textAccent,
                            fontFamily: 'monospace')),
                  ),
                  DeliveryStatusBadge(o.status),
                ],
              ),
              const SizedBox(height: 8),
              Text(o.customerName,
                  style: const TextStyle(
                      color: AppColors.textPrimary,
                      fontWeight: FontWeight.w600)),
              const SizedBox(height: 2),
              Text(o.address,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      color: AppColors.textSecondary, fontSize: 13)),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: Text(_timeFmt.format(o.createdAt),
                        style: const TextStyle(
                            color: AppColors.textSecondary, fontSize: 12)),
                  ),
                  Text(formatPrice(o.total),
                      style: const TextStyle(
                          color: AppColors.textPrimary,
                          fontFamily: 'monospace',
                          fontWeight: FontWeight.w700)),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
