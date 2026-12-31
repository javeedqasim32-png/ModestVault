import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_exception.dart';
import '../api/dio_client.dart';

/// What a report is about. Comments have their own endpoint
/// (CommentRepository.report); everything else goes through /api/v1/reports.
enum ReportTarget { user, listing, message, conversation }

extension on ReportTarget {
  String get wire => switch (this) {
        ReportTarget.user => 'USER',
        ReportTarget.listing => 'LISTING',
        ReportTarget.message => 'MESSAGE',
        ReportTarget.conversation => 'CONVERSATION',
      };
}

/// Reasons, in the order the report sheet lists them. Values match
/// REPORT_REASONS in src/lib/moderation/index.ts.
enum ReportReason {
  spam('SPAM', 'Spam'),
  scam('SCAM', 'Scam or fraud'),
  harassment('HARASSMENT', 'Harassment or hate'),
  inappropriate('INAPPROPRIATE', 'Inappropriate content'),
  counterfeit('COUNTERFEIT', 'Counterfeit or prohibited item'),
  other('OTHER', 'Something else');

  const ReportReason(this.wire, this.label);
  final String wire;
  final String label;
}

class BlockedUser {
  const BlockedUser({
    required this.id,
    required this.firstName,
    required this.lastName,
    this.profileImage,
  });

  final String id;
  final String firstName;
  final String lastName;
  final String? profileImage;

  String get displayName {
    final f = firstName.trim();
    final l = lastName.trim();
    return [f, if (l.isNotEmpty) '${l[0].toUpperCase()}.'].join(' ').trim();
  }

  factory BlockedUser.fromJson(Map<String, dynamic> json) => BlockedUser(
        id: json['id'] as String,
        firstName: (json['firstName'] as String?) ?? '',
        lastName: (json['lastName'] as String?) ?? '',
        profileImage: json['profileImage'] as String?,
      );
}

/// Report + block client (App Store guideline 1.2). The server enforces
/// every rule — blocked users can't message, offer or comment, and their
/// content drops out of the blocker's feeds — the app only calls it and
/// refreshes.
class ModerationRepository {
  ModerationRepository(this._dio);
  final Dio _dio;

  Future<void> report({
    required ReportTarget target,
    required String targetId,
    required ReportReason reason,
    String? details,
  }) async {
    try {
      await _dio.post<Map<String, dynamic>>('/api/v1/reports', data: {
        'targetType': target.wire,
        'targetId': targetId,
        'reason': reason.wire,
        if (details != null && details.trim().isNotEmpty) 'details': details.trim(),
      });
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  Future<void> block(String userId) async {
    try {
      await _dio.post<Map<String, dynamic>>('/api/v1/users/$userId/block');
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  Future<void> unblock(String userId) async {
    try {
      await _dio.delete<Map<String, dynamic>>('/api/v1/users/$userId/block');
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  Future<List<BlockedUser>> blockedUsers() async {
    try {
      final res = await _dio.get<Map<String, dynamic>>('/api/v1/blocks');
      return ((res.data?['users'] as List<dynamic>?) ?? [])
          .map((e) => BlockedUser.fromJson(e as Map<String, dynamic>))
          .toList();
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }
}

final moderationRepositoryProvider = Provider<ModerationRepository>((ref) {
  return ModerationRepository(ref.read(dioProvider));
});

final blockedUsersProvider = FutureProvider.autoDispose<List<BlockedUser>>((ref) {
  return ref.read(moderationRepositoryProvider).blockedUsers();
});
