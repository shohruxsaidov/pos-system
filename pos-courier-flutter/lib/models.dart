const paymentMethods = {'cash': 'Наличные', 'uzcard': 'Uzcard', 'humo': 'Humo'};

const statusLabels = {
  'confirmed': 'Собирается',
  'packed': 'Можно забирать',
  'delivering': 'В пути',
  'delivered': 'Доставлен',
};

class OrderItem {
  final String name, unit;
  final num qty, subtotal;

  OrderItem.fromJson(Map<String, dynamic> j)
      : name = j['name'],
        unit = j['unit'],
        qty = j['qty'],
        subtotal = j['subtotal'];
}

/// An order. Until it is taken, only the address, size and total are known.
class Order {
  final int id, itemCount;
  final String refNo, address;
  final double? lat, lng;
  final num total;
  final num? deliveryFee;
  final DateTime createdAt;

  final String status;
  final String? customerName, phone, comment;
  final List<String> allowedStatuses;
  final List<OrderItem> items;

  Order.fromJson(Map<String, dynamic> j)
      : id = j['id'],
        itemCount = j['item_count'],
        refNo = j['ref_no'],
        address = j['address'],
        lat = (j['lat'] as num?)?.toDouble(),
        lng = (j['lng'] as num?)?.toDouble(),
        total = j['total'],
        deliveryFee = j['delivery_fee'],
        createdAt = DateTime.parse(j['created_at']),
        status = j['status'] ?? 'packed',
        customerName = j['customer_name'],
        phone = j['phone'],
        comment = j['comment'],
        allowedStatuses = List<String>.from(j['allowed_statuses'] ?? const []),
        items = [for (final i in j['items'] ?? const []) OrderItem.fromJson(i)];
}

class DeliveredOrder {
  final String refNo, address;
  final num total;
  final String method;
  final DateTime deliveredAt;

  DeliveredOrder.fromJson(Map<String, dynamic> j)
      : refNo = j['ref_no'],
        address = j['address'],
        total = j['total'],
        method = paymentMethods[j['payment_method']] ?? '—',
        deliveredAt = DateTime.parse(j['delivered_at']);
}

class Day {
  final int count;
  final num total, fees;
  final Map<String, num> byMethod;
  final List<DeliveredOrder> orders;

  Day.fromJson(Map<String, dynamic> j)
      : count = j['count'],
        total = j['total'],
        fees = j['fees'],
        byMethod = Map<String, num>.from(j['by_method']),
        orders = [for (final o in j['orders']) DeliveredOrder.fromJson(o)];
}
