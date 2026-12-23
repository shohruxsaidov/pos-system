import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../config/app_theme.dart';
import '../models/cart_item.dart';
import '../models/product.dart';
import '../providers/connectivity_provider.dart';
import '../providers/warehouse_provider.dart';
import '../utils/format.dart';
import '../utils/money.dart';
import '../services/api_service.dart';
import '../services/offline_queue_service.dart';
import '../widgets/cart_sheet.dart';
import '../widgets/payment_sheet.dart';
import '../widgets/product_search_picker.dart';
import '../widgets/sale_product_card.dart';

class SalesScreen extends ConsumerStatefulWidget {
  const SalesScreen({super.key});

  @override
  ConsumerState<SalesScreen> createState() => _SalesScreenState();
}

class _SalesScreenState extends ConsumerState<SalesScreen>
    with AutomaticKeepAliveClientMixin {
  /// Keeps an unpaid cart when the user switches to another tab.
  @override
  bool get wantKeepAlive => true;

  final _searchCtrl = TextEditingController();
  final _searchFocus = FocusNode();
  String _query = '';
  int? _categoryId;
  final List<CartItem> _cart = [];
  bool _cartOpen = false;
  bool _paymentOpen = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(warehouseProvider.notifier).fetchProducts();
      ref.read(warehouseProvider.notifier).fetchCategories();
    });
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _searchFocus.dispose();
    super.dispose();
  }

  List<Product> _filtered(List<Product> products) {
    var list = products;
    // Inside a single category, honour the manual order number: numbered items
    // first in ascending order, then the unnumbered ones alphabetically.
    if (_categoryId != null) {
      list = list.where((p) => p.categoryId == _categoryId).toList()
        ..sort((a, b) {
          final aUnset = a.sortOrder > 0 ? 0 : 1;
          final bUnset = b.sortOrder > 0 ? 0 : 1;
          if (aUnset != bUnset) return aUnset - bUnset;
          if (a.sortOrder != b.sortOrder) {
            return a.sortOrder.compareTo(b.sortOrder);
          }
          return a.name.compareTo(b.name);
        });
    }
    if (_query.isEmpty) return list;
    final q = _query.toLowerCase();
    return list.where((p) {
      if (p.name.toLowerCase().contains(q)) return true;
      if (p.barcode?.contains(q) ?? false) return true;
      return p.barcodes.any(
        (b) => (b['barcode']?.toString() ?? '').contains(q),
      );
    }).toList();
  }

  void _onSearch(String val) {
    setState(() => _query = val);
  }

  Future<void> _onBarcodeSubmit() async {
    final q = _searchCtrl.text.trim();
    if (q.isEmpty) return;
    Product? product;
    try {
      final res = await apiService.get('/api/products/barcode/$q');
      product = Product.fromJson(res.data as Map<String, dynamic>);
    } catch (_) {
      // Offline / lookup failed — resolve from the local catalog cache.
      product = await _resolveFromLocal(q);
    }
    if (product != null) {
      _addToCart(product);
      _searchCtrl.clear();
      setState(() => _query = '');
      return;
    }
    // No exact barcode hit — fall back to a name search over the local
    // catalog so staff can still find items whose barcode is missing or
    // unscannable while offline, then pick one from the results.
    await _showNameSearchPicker(q);
  }

  /// Find a product for [barcode] in the in-memory list first, then the
  /// persisted offline cache. Matches primary and alternate barcodes.
  Future<Product?> _resolveFromLocal(String barcode) async {
    final loaded = ref.read(warehouseProvider).products;
    for (final p in loaded) {
      if (p.barcode == barcode ||
          p.barcodes.any((b) => b['barcode']?.toString() == barcode)) {
        return p;
      }
    }
    return resolveProductByBarcode(barcode);
  }

  /// Present the products whose name (or barcode) contains [query] and add
  /// the one the user taps to the cart. Auto-adds when there is a single
  /// match; shows nothing extra when there are none (the grid already
  /// renders its empty state).
  Future<void> _showNameSearchPicker(String query) async {
    final q = query.toLowerCase();
    final matches = ref.read(warehouseProvider).products.where((p) {
      if (p.name.toLowerCase().contains(q)) return true;
      if (p.barcode?.contains(query) ?? false) return true;
      return p.barcodes
          .any((b) => (b['barcode']?.toString() ?? '').contains(query));
    }).toList();
    if (matches.isEmpty) return;
    final selected =
        await ProductSearchPicker.show(context, query: query, matches: matches);
    if (selected != null) {
      _addToCart(selected);
      _searchCtrl.clear();
      setState(() => _query = '');
    }
  }

  void _addToCart(Product product) {
    final existing = _cart.indexWhere((c) => c.product.id == product.id);
    setState(() {
      if (existing >= 0) {
        _cart[existing].qty += 1;
      } else {
        _cart.add(CartItem(
            product: product, qty: 1, unitPrice: product.price));
      }
    });
  }

  /// Follows price changes made while a sale is open, so the cart never shows
  /// a different price from the product list.
  void _syncCartPrices(List<Product> before, List<Product> after) {
    if (_cart.isEmpty || identical(before, after)) return;
    final old = {for (final p in before) p.id: p.price};
    final now = {for (final p in after) p.id: p};
    setState(() {
      for (var i = 0; i < _cart.length; i++) {
        final p = now[_cart[i].product.id];
        if (p == null || p.price == old[p.id]) continue;
        _cart[i] = CartItem(product: p, qty: _cart[i].qty, unitPrice: p.price);
      }
    });
  }

  void _removeFromCart(CartItem item) {
    setState(() => _cart.remove(item));
  }

  void _updateQty(CartItem item, double newQty) {
    setState(() {
      final i = _cart.indexOf(item);
      if (i >= 0) _cart[i] = item.copyWith(qty: newQty);
    });
  }

  double get _cartTotal => sumMoney(_cart.map((item) => item.subtotal));

  Future<void> _processPayment({
    required String method,
    required double tendered,
    required double discount,
  }) async {
    final net = roundMoney((_cartTotal - discount).clamp(0, double.infinity));
    final payload = {
      'items': _cart
          .map((c) => {
                'product_id': c.product.id,
                'qty': c.qty,
                'unit_price': c.unitPrice,
                'discount': 0,
                'subtotal': c.subtotal,
              })
          .toList(),
      'subtotal': _cartTotal,
      'discount': discount,
      'tax': 0,
      'total': net,
      'payment_method': method,
      'tendered': tendered,
    };

    try {
      await ref.read(warehouseProvider.notifier).submitSale(payload);
      setState(() {
        _cart.clear();
        _paymentOpen = false;
        _cartOpen = false;
      });
      // if (mounted) {
      //   ScaffoldMessenger.of(context).showSnackBar(
      //     const SnackBar(
      //       content: Text('Sale completed!'),
      //       backgroundColor: AppColors.successBg,
      //       behavior: SnackBarBehavior.floating,
      //       margin: EdgeInsets.all(16),
      //     ),
      //   );
      // }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Error: $e'),
            backgroundColor: AppColors.dangerBg,
            behavior: SnackBarBehavior.floating,
            margin: const EdgeInsets.all(16),
          ),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final state = ref.watch(warehouseProvider);
    final isOnline = ref.watch(connectivityProvider);
    ref.listen(warehouseProvider.select((s) => s.products),
        (before, after) => _syncCartPrices(before ?? const [], after));
    final filtered = _filtered(state.products);
    return Scaffold(
      backgroundColor: AppColors.bgBase,
      body: SafeArea(
        child: Stack(
          children: [
            Column(
              children: [
                // Search bar
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: TextField(
                    controller: _searchCtrl,
                    focusNode: _searchFocus,
                    onChanged: _onSearch,
                    onSubmitted: (_) => _onBarcodeSubmit(),
                    style: const TextStyle(color: AppColors.textPrimary),
                    decoration: InputDecoration(
                      hintText: 'Сканировать или поиск...',
                      prefixIcon: const Icon(Icons.search,
                          color: AppColors.textMuted),
                      suffixIcon: _query.isNotEmpty
                          ? IconButton(
                              icon: const Icon(Icons.clear,
                                  color: AppColors.textMuted),
                              onPressed: () {
                                _searchCtrl.clear();
                                setState(() => _query = '');
                              },
                            )
                          : null,
                    ),
                  ),
                ),

                // Category tabs
                if (state.categories.isNotEmpty)
                  SizedBox(
                    height: 40,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      padding: const EdgeInsets.only(left: 12, right: 12),
                      children: [
                        _CatTab(
                          label: 'Все',
                          active: _categoryId == null,
                          onTap: () => setState(() => _categoryId = null),
                        ),
                        ...state.categories.map((c) => _CatTab(
                              label: c.name,
                              active: _categoryId == c.id,
                              onTap: () =>
                                  setState(() => _categoryId = c.id),
                            )),
                      ],
                    ),
                  ),
                const SizedBox(height: 10),

                // Products grid
                Expanded(
                  child: state.loading
                      ? const Center(
                          child: CircularProgressIndicator(
                              color: AppColors.accent1))
                      : filtered.isEmpty
                          ? const Center(
                              child: Text('Товары не найдены',
                                  style: TextStyle(
                                      color: AppColors.textMuted)))
                          : GridView.builder(
                              padding: const EdgeInsets.fromLTRB(
                                  12, 0, 12, 100),
                              gridDelegate:
                                  const SliverGridDelegateWithFixedCrossAxisCount(
                                crossAxisCount: 2,
                                crossAxisSpacing: 10,
                                mainAxisSpacing: 10,
                                mainAxisExtent: 130,
                              ),
                              itemCount: filtered.length,
                              itemBuilder: (_, i) {
                                final p = filtered[i];
                                // Truncating with toInt() showed a badge of 0
                                // for any sub-1 weight line. Round instead, and
                                // never drop a line that is in the cart to 0.
                                final rawQty = _cart
                                    .where((c) => c.product.id == p.id)
                                    .fold<double>(0, (s, c) => s + c.qty);
                                final cqty = rawQty <= 0
                                    ? 0
                                    : (rawQty.round() < 1 ? 1 : rawQty.round());
                                return SaleProductCard(
                                  product: p,
                                  cartQty: cqty,
                                  query: _query,
                                  onTap: () => _addToCart(p),
                                );
                              },
                            ),
                ),
              ],
            ),

            // Cart FAB
            if (_cart.isNotEmpty && !_cartOpen && !_paymentOpen)
              Positioned(
                bottom: 16,
                left: 16,
                right: 16,
                child: GestureDetector(
                  onTap: () {
                    if (!isOnline) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(
                          content: Text('Офлайн — используйте черновики'),
                          duration: Duration(seconds: 2),
                          behavior: SnackBarBehavior.floating,
                        ),
                      );
                      return;
                    }
                    setState(() => _cartOpen = true);
                  },
                  child: Container(
                    height: 60,
                    decoration: BoxDecoration(
                      gradient: AppColors.gradientHero,
                      borderRadius: BorderRadius.circular(14),
                      boxShadow: [
                        BoxShadow(
                          color: AppColors.hero2.withValues(alpha: 0.4),
                          blurRadius: 12,
                          offset: const Offset(0, 4),
                        ),
                      ],
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Padding(
                          padding: const EdgeInsets.only(left: 20),
                          child: Row(
                            children: [
                              Container(
                                padding: const EdgeInsets.all(4),
                                decoration: BoxDecoration(
                                  color: Colors.white.withValues(alpha: 0.2),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Text(
                                  '${_cart.length}',
                                  style: const TextStyle(
                                      color: Colors.white,
                                      fontWeight: FontWeight.bold),
                                ),
                              ),
                              const SizedBox(width: 10),
                              const Text('Корзина',
                                  style: TextStyle(
                                      color: Colors.white,
                                      fontWeight: FontWeight.w600,
                                      fontSize: 15)),
                            ],
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.only(right: 20),
                          child: Text(
                            formatPrice(_cartTotal),
                            style: const TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.bold,
                                fontSize: 16,
                                fontFamily: 'monospace'),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),

            // Cart Sheet
            if (_cartOpen)
              _BottomSheetOverlay(
                onClose: () => setState(() => _cartOpen = false),
                child: CartSheet(
                  items: _cart,
                  onUpdateQty: _updateQty,
                  onRemove: _removeFromCart,
                  onCheckout: () => setState(() {
                    _cartOpen = false;
                    _paymentOpen = true;
                  }),
                  onClose: () => setState(() => _cartOpen = false),
                ),
              ),

            // Payment Sheet
            if (_paymentOpen)
              _BottomSheetOverlay(
                onClose: () => setState(() => _paymentOpen = false),
                child: PaymentSheet(
                  total: _cartTotal,
                  onConfirm: ({required method, required tendered, required discount}) {
                    _processPayment(
                        method: method,
                        tendered: tendered,
                        discount: discount);
                  },
                  onClose: () => setState(() => _paymentOpen = false),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _BottomSheetOverlay extends StatelessWidget {
  final Widget child;
  final VoidCallback onClose;

  const _BottomSheetOverlay({required this.child, required this.onClose});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onClose,
      child: Container(
        color: Colors.black54,
        child: Align(
          alignment: Alignment.bottomCenter,
          child: GestureDetector(
            onTap: () {}, // prevent close on child tap
            child: child,
          ),
        ),
      ),
    );
  }
}

// ─── Category Tab ─────────────────────────────────────────────────────────────

class _CatTab extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;
  const _CatTab({
    required this.label,
    required this.active,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          decoration: BoxDecoration(
            color: active ? AppColors.accentGlow : AppColors.bgInput,
            borderRadius: BorderRadius.circular(20),
            border: Border.all(
                color: active
                    ? AppColors.accent1
                    : AppColors.borderDefault),
          ),
          child: Text(
            label,
            style: TextStyle(
              color: active ? AppColors.accent1 : AppColors.textSecondary,
              fontSize: 13,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ),
    );
  }
}
