# pos_courier

App for delivery couriers (Android and iOS). It talks to `pos-cloud` directly, so it works anywhere with internet.

1. In pos-desktop, a manager opens Доставка → Курьеры, adds the courier and shows the sign-in code.
2. The courier scans the QR code. It holds the server address and a one-time code, so the app has no address built in.
3. Packed orders appear under «Доступные». The first courier to tap «Взять заказ» gets the order.

```bash
flutter run                    # debug builds also accept http:// servers
flutter test
flutter build apk --release    # build/app/outputs/flutter-apk/app-release.apk
```

Release builds accept only `https://` servers. The APK is signed with the debug key of the computer that builds it: set up a release key before publishing in a store, and keep building updates on the same computer until then.

New orders are checked every 10 seconds while the app is open. There are no push notifications.
