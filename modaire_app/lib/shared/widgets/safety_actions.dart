import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../app/theme.dart';
import '../../core/api/api_exception.dart';
import '../../core/home/home_repository.dart';
import '../../core/listings/listing_repository.dart';
import '../../core/messages/message_repository.dart';
import '../../core/moderation/moderation_repository.dart';
import '../../core/search/search_controller.dart';
import '../../core/sellers/seller_profile_repository.dart';

/// Report + block UI shared by message threads, seller profiles, listings
/// and comments (App Store guideline 1.2). Every surface uses the same
/// sheet, dialog and wording so the safety tools look identical wherever
/// someone meets abusive content.

const _ink = Color(0xFF2F2925);
const _subtle = Color(0xFF8A7667);
const _danger = Color(0xFFB4463A);

/// Refresh everything a block or unblock changes: the inbox, feeds and
/// profiles now include or exclude that user.
void refreshAfterBlockChange(WidgetRef ref) {
  ref.invalidate(inboxProvider);
  ref.invalidate(homeContentProvider);
  ref.invalidate(browseListingsProvider);
  ref.invalidate(exploreListingsProvider);
  ref.invalidate(searchResultsProvider);
  ref.invalidate(sellerProfileProvider);
  ref.invalidate(blockedUsersProvider);
}

void _snack(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}

/// Ask for confirmation, then block. Returns true when the block went through.
Future<bool> confirmAndBlock(
  BuildContext context,
  WidgetRef ref, {
  required String userId,
  required String name,
}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      backgroundColor: ModaireColors.cream,
      title: Text('Block $name?',
          style: GoogleFonts.jost(fontSize: 17, fontWeight: FontWeight.w600, color: _ink)),
      content: Text(
        "They won't be able to message you, make offers on your items, or "
        "comment on your listings. You won't see their listings, comments or "
        "messages. They won't be told. You can unblock them anytime in "
        'Settings → Blocked users.',
        style: GoogleFonts.jost(fontSize: 14, height: 1.4, color: _ink),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(false),
          child: Text('Cancel', style: GoogleFonts.jost(color: _subtle)),
        ),
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(true),
          child: Text('Block',
              style: GoogleFonts.jost(fontWeight: FontWeight.w600, color: _danger)),
        ),
      ],
    ),
  );
  if (ok != true || !context.mounted) return false;

  try {
    await ref.read(moderationRepositoryProvider).block(userId);
    refreshAfterBlockChange(ref);
    if (context.mounted) _snack(context, '$name is blocked.');
    return true;
  } on ApiException catch (e) {
    if (context.mounted) _snack(context, e.message);
  } catch (_) {
    if (context.mounted) _snack(context, "Couldn't block. Please try again.");
  }
  return false;
}

/// Unblock without a confirmation (it's the safe direction).
Future<bool> unblock(
  BuildContext context,
  WidgetRef ref, {
  required String userId,
  required String name,
}) async {
  try {
    await ref.read(moderationRepositoryProvider).unblock(userId);
    refreshAfterBlockChange(ref);
    if (context.mounted) _snack(context, '$name is unblocked.');
    return true;
  } on ApiException catch (e) {
    if (context.mounted) _snack(context, e.message);
  } catch (_) {
    if (context.mounted) _snack(context, "Couldn't unblock. Please try again.");
  }
  return false;
}

/// Bottom sheet: pick a reason, optionally add details, submit.
/// Returns true when the report was sent.
Future<bool> showReportSheet(
  BuildContext context,
  WidgetRef ref, {
  required ReportTarget target,
  required String targetId,
  required String subject,
}) async {
  final sent = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    backgroundColor: ModaireColors.cream,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
    ),
    builder: (_) => _ReportSheet(target: target, targetId: targetId, subject: subject),
  );
  if (sent == true && context.mounted) {
    _snack(context, 'Thanks. Our team will review your report within 24 hours.');
  }
  return sent == true;
}

class _ReportSheet extends ConsumerStatefulWidget {
  const _ReportSheet({required this.target, required this.targetId, required this.subject});
  final ReportTarget target;
  final String targetId;
  final String subject;

  @override
  ConsumerState<_ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends ConsumerState<_ReportSheet> {
  ReportReason? _reason;
  final _details = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _details.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final reason = _reason;
    if (reason == null || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(moderationRepositoryProvider).report(
            target: widget.target,
            targetId: widget.targetId,
            reason: reason,
            details: _details.text,
          );
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      // Already reported counts as done from the user's point of view.
      if (e.code == 'CONFLICT') {
        if (mounted) Navigator.of(context).pop(true);
        return;
      }
      setState(() => _error = e.message);
    } catch (_) {
      setState(() => _error = "Couldn't send report. Please try again.");
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 12, 20, 20 + bottomInset),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 36,
                  height: 4,
                  decoration: BoxDecoration(
                    color: ModaireColors.border,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Text('Report ${widget.subject}',
                  style: GoogleFonts.jost(fontSize: 18, fontWeight: FontWeight.w600, color: _ink)),
              const SizedBox(height: 4),
              Text('Reports are confidential. What is the problem?',
                  style: GoogleFonts.jost(fontSize: 13, color: _subtle)),
              const SizedBox(height: 8),
              RadioGroup<ReportReason>(
                groupValue: _reason,
                onChanged: (v) {
                  if (!_busy) setState(() => _reason = v);
                },
                child: Column(
                  children: [
                    for (final r in ReportReason.values)
                      RadioListTile<ReportReason>(
                        value: r,
                        title: Text(r.label, style: GoogleFonts.jost(fontSize: 15, color: _ink)),
                        activeColor: ModaireColors.espresso,
                        contentPadding: EdgeInsets.zero,
                        dense: true,
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _details,
                enabled: !_busy,
                maxLength: 500,
                maxLines: 3,
                minLines: 2,
                style: GoogleFonts.jost(fontSize: 14, color: _ink),
                decoration: InputDecoration(
                  hintText: 'Add details (optional)',
                  hintStyle: GoogleFonts.jost(fontSize: 14, color: _subtle),
                  filled: true,
                  fillColor: Colors.white,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: const BorderSide(color: ModaireColors.border),
                  ),
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: 4),
                Text(_error!, style: GoogleFonts.jost(fontSize: 13, color: _danger)),
              ],
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: FilledButton(
                  onPressed: _reason == null || _busy ? null : _submit,
                  style: FilledButton.styleFrom(
                    backgroundColor: ModaireColors.espresso,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  ),
                  child: _busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : Text('Submit report',
                          style: GoogleFonts.jost(fontSize: 15, fontWeight: FontWeight.w600)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// "⋯" button with Report and (optionally) Block / Unblock. Put it in
/// ModaireAppBar.extraActions.
class SafetyMenuButton extends ConsumerWidget {
  const SafetyMenuButton({
    super.key,
    required this.reportTarget,
    required this.reportTargetId,
    required this.reportSubject,
    this.blockUserId,
    this.blockName = 'this user',
    this.isBlocked = false,
    this.onBlockChanged,
  });

  final ReportTarget reportTarget;
  final String reportTargetId;

  /// Shown in the sheet title: "Report `subject`".
  final String reportSubject;

  /// When null, the menu only offers Report (e.g. Modaire support).
  final String? blockUserId;
  final String blockName;
  final bool isBlocked;

  /// Called after a successful block (true) or unblock (false).
  final void Function(bool blocked)? onBlockChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return PopupMenuButton<String>(
      tooltip: 'More',
      icon: const Icon(LucideIcons.ellipsis, color: ModaireColors.tileTextPrimary),
      color: Colors.white,
      onSelected: (v) async {
        switch (v) {
          case 'report':
            await showReportSheet(context, ref,
                target: reportTarget, targetId: reportTargetId, subject: reportSubject);
          case 'block':
            final done = await confirmAndBlock(context, ref, userId: blockUserId!, name: blockName);
            if (done) onBlockChanged?.call(true);
          case 'unblock':
            final done = await unblock(context, ref, userId: blockUserId!, name: blockName);
            if (done) onBlockChanged?.call(false);
        }
      },
      itemBuilder: (_) => [
        PopupMenuItem(
          value: 'report',
          child: _MenuRow(icon: LucideIcons.flag, label: 'Report $reportSubject'),
        ),
        if (blockUserId != null)
          PopupMenuItem(
            value: isBlocked ? 'unblock' : 'block',
            child: _MenuRow(
              icon: LucideIcons.ban,
              label: isBlocked ? 'Unblock $blockName' : 'Block $blockName',
              danger: !isBlocked,
            ),
          ),
      ],
    );
  }
}

class _MenuRow extends StatelessWidget {
  const _MenuRow({required this.icon, required this.label, this.danger = false});
  final IconData icon;
  final String label;
  final bool danger;

  @override
  Widget build(BuildContext context) {
    final color = danger ? _danger : _ink;
    return Row(
      children: [
        Icon(icon, size: 18, color: color),
        const SizedBox(width: 10),
        Flexible(
          child: Text(label,
              overflow: TextOverflow.ellipsis,
              style: GoogleFonts.jost(fontSize: 14, color: color)),
        ),
      ],
    );
  }
}
