import { computed, ref } from 'vue'

export const lang = ref('uz')

const messages = {
  uz: {
    shop: 'Do‘kon', basket: 'Savat', orders: 'Buyurtmalar',
    openInTelegram: 'Do‘konni Telegram bot orqali oching.',
    retry: 'Qayta urinish',
    openUntil: (time) => `${time} gacha ochiq`, openNow: 'Ochiq', closedNow: 'Yopiq',
    phoneTitle: 'Telefon raqamingiz',
    phoneText: 'Buyurtmani tasdiqlash va kuryer bog‘lanishi uchun kerak.',
    sharePhone: 'Raqamni ulashish',
    phoneWaiting: 'Raqam kutilmoqda…',
    addressTitle: 'Yetkazib berish manzili',
    shareLocation: 'Joylashuvni ulashish',
    locationSaved: 'Joylashuv saqlandi. Yangilash',
    locationFailed: 'Joylashuv olinmadi. Ruxsat bering yoki manzilni to‘liq yozing.',
    addressLabel: 'Ko‘cha, uy, kirish, qavat, mo‘ljal',
    addressPlaceholder: 'Navoiy ko‘chasi 12, 2-kirish, 3-qavat',
    continue: 'Davom etish',
    search: 'Mahsulot qidirish', all: 'Hammasi',
    noProducts: 'Mahsulot topilmadi',
    outOfStock: 'Tugagan', add: 'Qo‘shish',
    left: (n) => `${n} ta qoldi`,
    emptyBasket: 'Savat bo‘sh', emptyBasketHint: 'Mahsulot qo‘shsangiz, shu yerda ko‘rinadi.', toShop: 'Mahsulot tanlash',
    change: 'O‘zgartirish', comment: 'Izoh (ixtiyoriy)',
    goods: 'Mahsulotlar', delivery: 'Yetkazib berish', total: 'Jami',
    feeLater: 'do‘kon belgilaydi',
    feeNote: 'Yetkazib berish narxini do‘kon belgilaydi va bot yakuniy summani yuboradi. Buyurtma yig‘ilguncha uni bekor qilishingiz mumkin.',
    payNote: 'To‘lov: qabul qilganda naqd yoki karta orqali.',
    placeOrder: 'Buyurtma berish',
    closed: (a, b) => `Hozir buyurtma qabul qilinmaydi. Ish vaqti: ${a}–${b}`,
    paused: 'Buyurtma qabul qilish vaqtincha to‘xtatilgan',
    ordered: 'Buyurtma qabul qilindi!',
    noOrders: 'Hali buyurtma yo‘q',
    cancel: 'Bekor qilish', cancelConfirm: 'Buyurtmani bekor qilasizmi?',
    minus: 'Kamaytirish', plus: 'Ko‘paytirish',
    status: { created: 'Qabul qilindi', confirmed: 'Tasdiqlandi', packed: 'Yig‘ildi', delivering: 'Yo‘lda', delivered: 'Yetkazildi', cancelled: 'Bekor qilindi' },
    errors: {
      network: 'Internet bilan aloqa yo‘q. Qayta urinib ko‘ring.',
      unauthorized: 'Seans tugadi. Do‘konni bot orqali qayta oching.',
      out_of_stock: 'Ba’zi mahsulotlar yetarli emas. Savat yangilandi — tekshirib, qayta yuboring.',
      price_changed: 'Narxlar o‘zgardi. Yangi summani tekshirib, qayta yuboring.',
      closed: 'Hozir buyurtma qabul qilinmaydi.',
      phone_required: 'Telefon raqami kerak.',
      phone_timeout: 'Raqam hali kelmadi. Qayta urinib ko‘ring.',
      phone_declined: 'Buyurtma berish uchun raqamni ulashing.',
      address_required: 'Manzilni kiriting.',
      too_many_orders: 'Tasdiqlanmagan buyurtmalar ko‘p. Tasdiqlanishini kuting.',
      cannot_cancel: 'Buyurtmani endi bekor qilib bo‘lmaydi.',
      server_error: 'Xatolik yuz berdi. Qayta urinib ko‘ring.'
    }
  },
  ru: {
    shop: 'Магазин', basket: 'Корзина', orders: 'Заказы',
    openInTelegram: 'Откройте магазин через бота в Telegram.',
    retry: 'Повторить',
    openUntil: (time) => `Открыто до ${time}`, openNow: 'Открыто', closedNow: 'Закрыто',
    phoneTitle: 'Ваш номер телефона',
    phoneText: 'Нужен, чтобы подтвердить заказ и для связи с курьером.',
    sharePhone: 'Поделиться номером',
    phoneWaiting: 'Ждём номер…',
    addressTitle: 'Адрес доставки',
    shareLocation: 'Поделиться геолокацией',
    locationSaved: 'Геолокация сохранена. Обновить',
    locationFailed: 'Не удалось получить геолокацию. Разрешите доступ или напишите полный адрес.',
    addressLabel: 'Улица, дом, подъезд, этаж, ориентир',
    addressPlaceholder: 'ул. Навои 12, подъезд 2, этаж 3',
    continue: 'Продолжить',
    search: 'Поиск товара', all: 'Все',
    noProducts: 'Товары не найдены',
    outOfStock: 'Нет в наличии', add: 'Добавить',
    left: (n) => `Осталось ${n}`,
    emptyBasket: 'Корзина пуста', emptyBasketHint: 'Добавьте товары, и они появятся здесь.', toShop: 'Выбрать товары',
    change: 'Изменить', comment: 'Комментарий (необязательно)',
    goods: 'Товары', delivery: 'Доставка', total: 'Итого',
    feeLater: 'укажет магазин',
    feeNote: 'Стоимость доставки укажет магазин, а бот пришлёт итоговую сумму. До сборки заказ можно отменить.',
    payNote: 'Оплата при получении: наличными или картой.',
    placeOrder: 'Оформить заказ',
    closed: (a, b) => `Сейчас заказы не принимаются. Часы работы: ${a}–${b}`,
    paused: 'Приём заказов временно приостановлен',
    ordered: 'Заказ принят!',
    noOrders: 'Заказов пока нет',
    cancel: 'Отменить', cancelConfirm: 'Отменить заказ?',
    minus: 'Меньше', plus: 'Больше',
    status: { created: 'Принят', confirmed: 'Подтверждён', packed: 'Собран', delivering: 'В пути', delivered: 'Доставлен', cancelled: 'Отменён' },
    errors: {
      network: 'Нет связи с интернетом. Попробуйте ещё раз.',
      unauthorized: 'Сеанс истёк. Откройте магазин через бота заново.',
      out_of_stock: 'Некоторых товаров не хватает. Корзина обновлена — проверьте и отправьте снова.',
      price_changed: 'Цены изменились. Проверьте новую сумму и отправьте снова.',
      closed: 'Сейчас заказы не принимаются.',
      phone_required: 'Нужен номер телефона.',
      phone_timeout: 'Номер ещё не пришёл. Попробуйте ещё раз.',
      phone_declined: 'Чтобы сделать заказ, поделитесь номером.',
      address_required: 'Укажите адрес.',
      too_many_orders: 'Слишком много неподтверждённых заказов. Дождитесь подтверждения.',
      cannot_cancel: 'Заказ уже нельзя отменить.',
      server_error: 'Произошла ошибка. Попробуйте ещё раз.'
    }
  }
}

export const t = computed(() => messages[lang.value])
export const errorText = (e) => t.value.errors[e?.code] || t.value.errors.server_error

export function formatPrice(n) {
  const [int, dec] = Number(n || 0).toFixed(2).split('.')
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0')}.${dec}`
}
