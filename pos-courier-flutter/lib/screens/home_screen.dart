import 'package:material_ui/material_ui.dart';

import '../app_state.dart';
import '../format.dart';
import '../models.dart';
import '../theme.dart';
import '../widgets/common.dart';
import 'order_screen.dart';

class HomeScreen extends StatefulWidget {
  final AppState state;
  const HomeScreen({super.key, required this.state});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;
  int? _taking;
  String? _todayError;
  bool _checkingUpdate = false;

  AppState get state => widget.state;

  Future<void> _loadToday() async {
    setState(() => _todayError = null);
    try {
      await state.loadToday();
    } catch (e) {
      if (mounted) setState(() => _todayError = '$e');
    }
  }

  void _open(int tab) {
    setState(() => _tab = tab);
    if (tab == 2) _loadToday();
  }

  Future<void> _take(Order o) async {
    setState(() => _taking = o.id);
    final ok = await attempt(context, () => state.take(o));
    if (!mounted) return;
    setState(() => _taking = null);
    if (ok) _open(0);
  }

  Future<void> _checkUpdate() async {
    setState(() => _checkingUpdate = true);
    final ok = await attempt(context, state.checkUpdate);
    if (!mounted) return;
    setState(() => _checkingUpdate = false);
    if (ok && state.updateVersion == null) showMessage(context, 'Установлена последняя версия');
  }

  Future<void> _signOut() async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Выйти из аккаунта?'),
        content: const Text('Чтобы войти снова, понадобится новый код от менеджера.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Назад')),
          TextButton(onPressed: () => Navigator.pop(context, true), child: const Text('Выйти')),
        ],
      ),
    );
    if (sure == true) await state.signOut();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final available = state.available;
    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(state.courierName),
          if (state.storeName.isNotEmpty)
            Text(state.storeName,
                style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w400)),
        ]),
        actions: [
          IconButton(tooltip: 'Выйти', onPressed: _signOut, icon: const Icon(Icons.logout)),
        ],
      ),
      body: Column(children: [
        if (state.connectionError != null)
          _Banner(
            color: scheme.errorContainer,
            textColor: scheme.onErrorContainer,
            icon: Icons.wifi_off,
            text: available == null
                ? '${state.connectionError}. Пробуем ещё раз…'
                : '${state.connectionError}. Показаны последние данные',
          ),
        if (state.notices.isNotEmpty)
          _Banner(
            color: scheme.errorContainer,
            textColor: scheme.onErrorContainer,
            icon: Icons.info_outline,
            text: state.notices.join('\n'),
            onClose: state.dismissNotices,
          ),
        if (state.updateVersion != null && !state.updateDismissed)
          _Banner(
            color: popYellow,
            textColor: onPop,
            icon: Icons.system_update,
            text: 'Доступна версия ${state.updateVersion}',
            actionLabel: 'Скачать',
            onAction: () => downloadUpdate(context, state.api.downloadUrl),
            onClose: state.dismissUpdate,
          ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _tab == 2 ? _loadToday : state.refresh,
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(14),
              children: _tab == 2
                  ? _todayView(scheme)
                  : available == null
                      ? [
                          if (state.connectionError == null)
                            const Padding(
                                padding: EdgeInsets.only(top: 120),
                                child: Center(child: CircularProgressIndicator()))
                        ]
                      : _tab == 0
                          ? _mineView()
                          : _availableView(available),
            ),
          ),
        ),
      ]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: _open,
        destinations: [
          _destination(Icons.delivery_dining, 'Мои', state.mine.length),
          _destination(Icons.inventory_2_outlined, 'Доступные', available?.length ?? 0),
          _destination(Icons.payments_outlined, 'Сегодня', 0),
        ],
      ),
    );
  }

  Widget _destination(IconData icon, String label, int count) => NavigationDestination(
        icon: Badge(isLabelVisible: count > 0, label: Text('$count'), child: Icon(icon)),
        label: label,
      );

  List<Widget> _mineView() => state.mine.isEmpty
      ? const [
          EmptyState(
              icon: Icons.delivery_dining,
              title: 'У вас нет заказов',
              text: 'Возьмите заказ на вкладке «Доступные».')
        ]
      : [
          for (final o in state.mine)
            _OrderCard(
              order: o,
              badge: StatusBadge(o.status),
              onTap: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                      builder: (_) => OrderScreen(state: state, orderId: o.id))),
            ),
        ];

  List<Widget> _availableView(List<Order> orders) => orders.isEmpty
      ? const [
          EmptyState(
              icon: Icons.inventory_2_outlined,
              title: 'Свободных заказов нет',
              text: 'Собранные заказы появятся здесь сами.')
        ]
      : [
          for (final o in orders)
            _OrderCard(
              order: o,
              footer: Row(children: [
                OutlinedButton(
                    onPressed: () => openMap(context, o),
                    child: const Icon(Icons.map_outlined, semanticLabel: 'На карте')),
                const SizedBox(width: 10),
                Expanded(
                  child: FilledButton(
                    onPressed: _taking == null ? () => _take(o) : null,
                    child: Text(_taking == o.id ? 'Берём…' : 'Взять заказ'),
                  ),
                ),
              ]),
            ),
        ];

  List<Widget> _todayView(ColorScheme scheme) {
    final day = state.today;
    if (day == null) {
      return [
        Padding(
          padding: const EdgeInsets.only(top: 120),
          child: Center(
            child: _todayError == null
                ? const CircularProgressIndicator()
                : Column(children: [
                    Text(_todayError!, style: const TextStyle(fontSize: 17)),
                    const SizedBox(height: 16),
                    FilledButton(onPressed: _loadToday, child: const Text('Повторить')),
                  ]),
          ),
        )
      ];
    }
    final hint = TextStyle(fontSize: 15, color: scheme.onSurfaceVariant);
    return [
      if (_todayError != null)
        Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Text(_todayError!, style: TextStyle(color: scheme.error, fontSize: 16))),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Наличные на руках за сегодня', style: hint),
            Text(formatPrice(day.byMethod['cash'] ?? 0),
                style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w800)),
            const Divider(height: 28),
            LineRow('Доставлено', plural(day.count, 'заказ', 'заказа', 'заказов')),
            LineRow('Uzcard', formatPrice(day.byMethod['uzcard'] ?? 0)),
            LineRow('Humo', formatPrice(day.byMethod['humo'] ?? 0)),
            LineRow('Всего получено', formatPrice(day.total)),
            LineRow('в том числе за доставку', formatPrice(day.fees)),
          ]),
        ),
      ),
      const SizedBox(height: 12),
      for (final o in day.orders)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text(o.address,
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
                LineRow('${formatTime(o.deliveredAt)} · ${o.method}', formatPrice(o.total)),
              ]),
            ),
          ),
        ),
      if (state.canUpdate) ...[
        const SizedBox(height: 12),
        Text('Версия ${state.version}', textAlign: TextAlign.center, style: hint),
        if (state.updateVersion != null)
          TextButton(
              onPressed: () => downloadUpdate(context, state.api.downloadUrl),
              child: Text('Скачать версию ${state.updateVersion}'))
        else
          TextButton(
              onPressed: _checkingUpdate ? null : _checkUpdate,
              child: Text(_checkingUpdate ? 'Проверяем…' : 'Проверить обновления')),
      ],
    ];
  }
}

class _OrderCard extends StatelessWidget {
  final Order order;
  final Widget? badge, footer;
  final VoidCallback? onTap;
  const _OrderCard({required this.order, this.badge, this.footer, this.onTap});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 8,
                runSpacing: 6,
                children: [
                  Text('${order.refNo} · ${formatTime(order.createdAt)}',
                      style: TextStyle(fontSize: 14, color: scheme.onSurfaceVariant)),
                  ?badge,
                ],
              ),
              const SizedBox(height: 10),
              Text(order.address,
                  style: const TextStyle(fontSize: 20, height: 1.25, fontWeight: FontWeight.w700)),
              const SizedBox(height: 10),
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 12,
                children: [
                  Text(plural(order.itemCount, 'товар', 'товара', 'товаров'),
                      style: TextStyle(fontSize: 16, color: scheme.onSurfaceVariant)),
                  Text(formatPrice(order.total),
                      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                ],
              ),
              if (footer != null) ...[const SizedBox(height: 14), footer!],
            ]),
          ),
        ),
      ),
    );
  }
}

class LineRow extends StatelessWidget {
  final String label, value;
  const LineRow(this.label, this.value, {super.key});

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        // Wraps the value under the label when the text is enlarged.
        child: Wrap(alignment: WrapAlignment.spaceBetween, spacing: 12, children: [
          Text(label, style: const TextStyle(fontSize: 16)),
          Text(value, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
        ]),
      );
}

class _Banner extends StatelessWidget {
  final Color color, textColor;
  final IconData icon;
  final String text;
  final String? actionLabel;
  final VoidCallback? onAction, onClose;
  const _Banner(
      {required this.color,
      required this.textColor,
      required this.icon,
      required this.text,
      this.actionLabel,
      this.onAction,
      this.onClose});

  @override
  Widget build(BuildContext context) => Container(
        color: color,
        constraints: const BoxConstraints(minHeight: 52),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
        child: Row(children: [
          Icon(icon, color: textColor),
          const SizedBox(width: 12),
          Expanded(
            // The action wraps under the text on small screens.
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(text, style: TextStyle(fontSize: 15, color: textColor)),
                if (actionLabel != null)
                  TextButton(
                      onPressed: onAction,
                      style: TextButton.styleFrom(foregroundColor: textColor),
                      child: Text(actionLabel!,
                          style: const TextStyle(fontWeight: FontWeight.w700))),
              ],
            ),
          ),
          if (onClose != null)
            IconButton(
                tooltip: 'Закрыть', onPressed: onClose, icon: Icon(Icons.close, color: textColor)),
        ]),
      );
}
