class DeliveryItem {
  final String name;
  final String unit;
  final num qty;
  final num unitPrice;
  final num subtotal;

  const DeliveryItem({
    required this.name,
    required this.unit,
    required this.qty,
    required this.unitPrice,
    required this.subtotal,
  });

  factory DeliveryItem.fromJson(Map<String, dynamic> json) => DeliveryItem(
        name: json['product_name'] as String,
        unit: json['unit'] as String,
        qty: json['qty'] as num,
        unitPrice: json['unit_price'] as num,
        subtotal: json['subtotal'] as num,
      );
}

class DeliveryOrder {
  final int id;
  final String refNo;
  final String status;
  final String customerName;
  final String phone;
  final String address;
  final String? comment;
  final String? cancelReason;
  final num? lat;
  final num? lng;
  final num subtotal;

  /// Null until a manager confirms the order.
  final num? deliveryFee;
  final num total;
  final DateTime createdAt;

  /// Next statuses the logged-in user may set; decided by the backend.
  final List<String> allowedStatuses;

  /// Empty in list responses; filled by the detail endpoint.
  final List<DeliveryItem> items;

  const DeliveryOrder({
    required this.id,
    required this.refNo,
    required this.status,
    required this.customerName,
    required this.phone,
    required this.address,
    this.comment,
    this.cancelReason,
    this.lat,
    this.lng,
    required this.subtotal,
    this.deliveryFee,
    required this.total,
    required this.createdAt,
    required this.allowedStatuses,
    required this.items,
  });

  factory DeliveryOrder.fromJson(Map<String, dynamic> json) => DeliveryOrder(
        id: json['id'] as int,
        refNo: json['ref_no'] as String,
        status: json['status'] as String,
        customerName: json['customer_name'] as String,
        phone: json['phone'] as String,
        address: json['address'] as String,
        comment: json['comment'] as String?,
        cancelReason: json['cancel_reason'] as String?,
        lat: json['lat'] as num?,
        lng: json['lng'] as num?,
        subtotal: json['subtotal'] as num,
        deliveryFee: json['delivery_fee'] as num?,
        total: json['total'] as num,
        createdAt: DateTime.parse(json['created_at'] as String).toLocal(),
        allowedStatuses: List<String>.from(json['allowed_statuses'] as List),
        items: (json['items'] as List? ?? [])
            .map((i) => DeliveryItem.fromJson(i as Map<String, dynamic>))
            .toList(),
      );
}
