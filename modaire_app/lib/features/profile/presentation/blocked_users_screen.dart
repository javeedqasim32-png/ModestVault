import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../../app/theme.dart';
import '../../../core/moderation/moderation_repository.dart';
import '../../../shared/utils/asset_url.dart';
import '../../../shared/widgets/modaire_app_bar.dart';
import '../../../shared/widgets/safety_actions.dart';

/// Account → Blocked users. Lists everyone the user has blocked, with an
/// Unblock button on each row.
class BlockedUsersScreen extends ConsumerWidget {
  const BlockedUsersScreen({super.key});

  static const _ink = Color(0xFF2F2925);
  static const _subtle = Color(0xFF8A7667);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(blockedUsersProvider);
    return Scaffold(
      backgroundColor: ModaireColors.cream,
      appBar: const ModaireAppBar(),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
        children: [
          Text('Blocked users',
              style: GoogleFonts.cormorantGaramond(
                  fontSize: 30, fontWeight: FontWeight.w500, color: _ink)),
          const SizedBox(height: 6),
          Text(
            "Blocked users can't message you, make offers on your items, or "
            "comment on your listings, and you won't see their content.",
            style: GoogleFonts.jost(fontSize: 13, height: 1.4, color: _subtle),
          ),
          const SizedBox(height: 20),
          ...async.when(
            loading: () => const [
              Padding(
                padding: EdgeInsets.only(top: 40),
                child: Center(
                  child: CircularProgressIndicator(
                      color: ModaireColors.espresso, strokeWidth: 2),
                ),
              ),
            ],
            error: (_, __) => [
              Padding(
                padding: const EdgeInsets.only(top: 40),
                child: Column(
                  children: [
                    Text("Couldn't load blocked users",
                        style: GoogleFonts.jost(fontSize: 14, color: _subtle)),
                    TextButton(
                      onPressed: () => ref.invalidate(blockedUsersProvider),
                      child: const Text('Try again'),
                    ),
                  ],
                ),
              ),
            ],
            data: (users) => users.isEmpty
                ? [
                    Padding(
                      padding: const EdgeInsets.only(top: 40),
                      child: Center(
                        child: Text("You haven't blocked anyone.",
                            style: GoogleFonts.jost(fontSize: 14, color: _subtle)),
                      ),
                    ),
                  ]
                : [
                    for (final u in users)
                      _BlockedRow(
                        user: u,
                        onUnblock: () =>
                            unblock(context, ref, userId: u.id, name: u.displayName),
                      ),
                  ],
          ),
        ],
      ),
    );
  }
}

class _BlockedRow extends StatelessWidget {
  const _BlockedRow({required this.user, required this.onUnblock});
  final BlockedUser user;
  final VoidCallback onUnblock;

  @override
  Widget build(BuildContext context) {
    final initial = user.firstName.isNotEmpty ? user.firstName[0].toUpperCase() : 'M';
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 12),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: ModaireColors.border)),
      ),
      child: Row(
        children: [
          ClipOval(
            child: SizedBox(
              width: 40,
              height: 40,
              child: user.profileImage != null
                  ? CachedNetworkImage(
                      imageUrl: resolveAssetUrl(user.profileImage!),
                      fit: BoxFit.cover,
                    )
                  : Container(
                      color: ModaireColors.sellerAvatarBg,
                      alignment: Alignment.center,
                      child: Text(initial,
                          style: GoogleFonts.cormorantGaramond(
                              fontSize: 18, color: const Color(0xFF7A6050))),
                    ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(user.displayName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: GoogleFonts.jost(
                    fontSize: 15, fontWeight: FontWeight.w500, color: BlockedUsersScreen._ink)),
          ),
          OutlinedButton(
            onPressed: onUnblock,
            style: OutlinedButton.styleFrom(
              foregroundColor: ModaireColors.espresso,
              side: const BorderSide(color: ModaireColors.border),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
            child: Text('Unblock', style: GoogleFonts.jost(fontSize: 13)),
          ),
        ],
      ),
    );
  }
}
