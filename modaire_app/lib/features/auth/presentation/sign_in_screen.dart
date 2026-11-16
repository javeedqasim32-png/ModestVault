import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';

/// Editorial welcome / auth landing: a full-bleed background photo with the
/// MODAIRE wordmark, an editorial headline, and the sign-in options. The
/// email + password form lives on its own screen reached via "Sign in".
class SignInScreen extends ConsumerWidget {
  const SignInScreen({super.key});

  static const _cream = Color(0xFFF6EFE7);
  static const _gold = Color(0xFFAE8A4E);
  static const _onGold = Color(0xFF2A2018);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.dark.copyWith(statusBarColor: Colors.transparent),
      child: Scaffold(
        body: Stack(
          fit: StackFit.expand,
          children: [
            // Background photo
            Image.asset(
              'assets/images/auth_background.jpg',
              fit: BoxFit.cover,
              errorBuilder: (_, __, ___) => const DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [Color(0xFFD9C7AD), Color(0xFFB39B7C), Color(0xFF6E5A47)],
                  ),
                ),
              ),
            ),
            // Gentle scrim so the buttons and bottom text stay legible
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [Color(0x1A000000), Color(0x00000000), Color(0x00000000), Color(0x59000000)],
                  stops: [0.0, 0.25, 0.6, 1.0],
                ),
              ),
            ),
            SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(24, 10, 24, 14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const SizedBox(height: 6),
                    _wordmark(),
                    const SizedBox(height: 36),
                    _headline(),
                    const Spacer(),
                    _primaryButton(
                      label: 'Sign in',
                      trailingArrow: true,
                      onPressed: () => context.pushNamed('email-login'),
                    ),
                    const SizedBox(height: 18),
                    _signUpRow(context),
                    const SizedBox(height: 4),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _wordmark() => Column(
        children: [
          Text(
            'MODAIRE',
            textAlign: TextAlign.center,
            style: GoogleFonts.cormorantGaramond(
              fontSize: 40,
              fontWeight: FontWeight.w500,
              color: _cream,
              letterSpacing: 10,
              height: 1.0,
              shadows: const [Shadow(color: Color(0x59000000), blurRadius: 16, offset: Offset(0, 2))],
            ),
          ),
          const SizedBox(height: 10),
          Text(
            'PRE-LOVED · CURATED · TIMELESS',
            textAlign: TextAlign.center,
            style: GoogleFonts.jost(
              fontSize: 10.5,
              fontWeight: FontWeight.w400,
              color: _cream.withValues(alpha: 0.92),
              letterSpacing: 3,
              shadows: const [Shadow(color: Color(0x4D000000), blurRadius: 10)],
            ),
          ),
        ],
      );

  Widget _headline() => Align(
        alignment: Alignment.centerLeft,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'Pre-Loved\nDesigner Fashion\nFor Every\nChapter',
              style: GoogleFonts.cormorantGaramond(
                fontSize: 34,
                fontWeight: FontWeight.w500,
                color: _cream,
                height: 1.12,
                shadows: const [Shadow(color: Color(0x73000000), blurRadius: 14, offset: Offset(0, 2))],
              ),
            ),
            const SizedBox(height: 16),
            Container(width: 46, height: 1.5, color: _cream.withValues(alpha: 0.8)),
          ],
        ),
      );

  Widget _primaryButton({required String label, required VoidCallback onPressed, bool trailingArrow = false}) {
    return SizedBox(
      height: 56,
      child: ElevatedButton(
        onPressed: onPressed,
        style: ElevatedButton.styleFrom(
          backgroundColor: _gold,
          foregroundColor: _onGold,
          elevation: 0,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(32)),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(
              label,
              style: GoogleFonts.jost(fontSize: 16, fontWeight: FontWeight.w500, color: _onGold),
            ),
            if (trailingArrow) ...[
              const SizedBox(width: 8),
              const Icon(Icons.arrow_forward, size: 18, color: _onGold),
            ],
          ],
        ),
      ),
    );
  }

  Widget _signUpRow(BuildContext context) => Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(
            "Don't have an account?",
            style: GoogleFonts.jost(
              fontSize: 14,
              color: _cream,
              shadows: const [Shadow(color: Color(0x59000000), blurRadius: 8)],
            ),
          ),
          TextButton(
            onPressed: () => context.goNamed('signup'),
            style: TextButton.styleFrom(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
              minimumSize: Size.zero,
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: Text(
              'Sign up',
              style: GoogleFonts.jost(fontSize: 14, fontWeight: FontWeight.w600, color: _gold),
            ),
          ),
        ],
      );
}
