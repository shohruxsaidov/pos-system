import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../theme.dart';
import 'scan_screen.dart';

class LoginScreen extends StatefulWidget {
  final AppState state;
  const LoginScreen({super.key, required this.state});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _server = TextEditingController();
  final _code = TextEditingController();
  bool _manual = false;
  bool _busy = false;
  late String? _error = widget.state.signOutReason;

  @override
  void dispose() {
    _server.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _signIn(String server, String code) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.state.signIn(server, code);
    } on ApiException catch (e) {
      _error = e.message;
    } catch (_) {
      _error = 'Не удалось сохранить вход на этом телефоне';
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _scan() async {
    final raw = await Navigator.push<String>(
        context, MaterialPageRoute(builder: (_) => const ScanScreen()));
    if (raw == null || !mounted) return;
    final link = parseLoginLink(raw);
    if (link == null) return setState(() => _error = 'Это не код для входа курьера');
    await _signIn(link.server, link.code);
  }

  void _submitManual() {
    final server = normalizeServer(_server.text);
    if (server == null) return setState(() => _error = 'Проверьте адрес сервера');
    if (_code.text.trim().isEmpty) return setState(() => _error = 'Введите код');
    _signIn(server, _code.text);
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: Container(
                    width: 84,
                    height: 84,
                    decoration:
                        BoxDecoration(color: popYellow, borderRadius: BorderRadius.circular(28)),
                    child: const Icon(Icons.delivery_dining, size: 48, color: onPop),
                  ),
                ),
                const SizedBox(height: 24),
                const Text('Вход для курьера',
                    style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800)),
                const SizedBox(height: 8),
                Text('Попросите менеджера открыть «Доставка → Курьеры → Код входа» и отсканируйте код.',
                    style: TextStyle(fontSize: 17, height: 1.4, color: scheme.onSurfaceVariant)),
                const SizedBox(height: 24),
                if (_error != null) ...[
                  Text(_error!,
                      style: TextStyle(
                          fontSize: 16, color: scheme.error, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 16),
                ],
                FilledButton.icon(
                  onPressed: _busy ? null : _scan,
                  icon: _busy
                      ? const SizedBox.square(
                          dimension: 20, child: CircularProgressIndicator(strokeWidth: 2.5))
                      : const Icon(Icons.qr_code_scanner),
                  label: const Text('Сканировать код'),
                ),
                const SizedBox(height: 8),
                if (!_manual)
                  TextButton(
                      onPressed: () => setState(() => _manual = true),
                      child: const Text('Ввести вручную', style: TextStyle(fontSize: 16)))
                else ...[
                  const SizedBox(height: 12),
                  TextField(
                    controller: _server,
                    keyboardType: TextInputType.url,
                    autocorrect: false,
                    textInputAction: TextInputAction.next,
                    decoration: const InputDecoration(
                        labelText: 'Адрес сервера', hintText: 'https://…'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _code,
                    autocorrect: false,
                    enableSuggestions: false,
                    textCapitalization: TextCapitalization.characters,
                    inputFormatters: [LengthLimitingTextInputFormatter(20)],
                    decoration: const InputDecoration(
                        labelText: 'Код', hintText: 'ABCDE-23456'),
                    onSubmitted: (_) => _busy ? null : _submitManual(),
                  ),
                  const SizedBox(height: 12),
                  OutlinedButton(
                      onPressed: _busy ? null : _submitManual, child: const Text('Войти')),
                ],
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
