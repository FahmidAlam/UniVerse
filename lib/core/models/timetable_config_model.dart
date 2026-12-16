// PHASE A: Extended TimetableRoom and TimetableFaculty with Routine Committee rule metadata
import 'package:universe/core/models/admin_catalog_models.dart';

typedef FacultyMember = TimetableFaculty;

class TimetableRoom {
  final String id;
  final String name;
  final String? building;
  final bool isLab;
  final bool isGallery;
  final bool isActive;
  final int? capacity;
  final RoomClassification? classification;
  final String? buildingAndFloor;
  final bool inActiveSemesterPool;
  final List<String> boundCourseCodes;
  final Map<String, bool> declaredWindowMatrix;

  const TimetableRoom({
    required this.id,
    required this.name,
    this.building,
    this.isLab = false,
    this.isGallery = false,
    this.isActive = true,
    this.capacity,
    this.classification,
    this.buildingAndFloor,
    this.inActiveSemesterPool = true,
    this.boundCourseCodes = const [],
    this.declaredWindowMatrix = const {},
  });

  factory TimetableRoom.fromMap(Map<String, dynamic> m) {
    final rawClass = m['classification'] as String?;
    final bound = ((m['bound_course_codes'] as List?) ?? const [])
        .map((e) => e.toString())
        .toList();
    final rawMatrix = m['declared_window_matrix'] as Map?;
    final matrix = <String, bool>{};
    if (rawMatrix != null) {
      for (final entry in rawMatrix.entries) {
        matrix[entry.key.toString()] = entry.value == true;
      }
    }
    final isLab = (m['is_lab'] as bool?) ?? false;
    final isGallery = (m['is_gallery'] as bool?) ?? false;
    final isActive = (m['is_active'] as bool?) ?? true;

    return TimetableRoom(
      id: (m['id'] as String?) ?? '',
      name: (m['name'] as String?) ?? '',
      building: m['building'] as String?,
      isLab: isLab,
      isGallery: isGallery,
      isActive: isActive,
      capacity: (m['capacity'] as num?)?.toInt(),
      classification: rawClass != null ? RoomClassification.fromString(rawClass) : null,
      buildingAndFloor: m['building_and_floor'] as String?,
      inActiveSemesterPool: (m['in_active_semester_pool'] as bool?) ?? isActive,
      boundCourseCodes: bound,
      declaredWindowMatrix: matrix,
    );
  }

  Map<String, dynamic> toMap() => {
        if (id.isNotEmpty) 'id': id,
        'name': name,
        'building': building,
        'is_lab': isLab,
        'is_gallery': isGallery,
        'is_active': isActive,
        if (capacity != null) 'capacity': capacity,
        if (classification != null) 'classification': classification!.name,
        if (buildingAndFloor != null) 'building_and_floor': buildingAndFloor,
        'in_active_semester_pool': inActiveSemesterPool,
        'bound_course_codes': boundCourseCodes,
        'declared_window_matrix': declaredWindowMatrix,
      };

  String get kind => isLab ? 'Lab' : (isGallery ? 'Gallery' : 'Theory');

  RoomClassification get roomClassification {
    if (classification != null) return classification!;
    if (isGallery) return RoomClassification.lectureGallery;
    if (isPhysicsLab) return RoomClassification.physicsLab;
    if (isEclLab) return RoomClassification.eclLab;
    if (isLab) return RoomClassification.cseComputerLab;
    return RoomClassification.generalClassroom;
  }

  bool get isEclLab =>
      name.toUpperCase().contains('ECL') ||
      (building?.toUpperCase().contains('EEE') ?? false);

  bool get isPhysicsLab =>
      name.toUpperCase().contains('PHY') ||
      (building?.toUpperCase().contains('PHYSICS') ?? false);

  bool get isComputerLab => isLab && !isEclLab && !isPhysicsLab;

  bool get isGeneralClassroom => !isLab && !isGallery;

  TimetableRoom copyWith({
    String? name,
    String? building,
    bool? isLab,
    bool? isGallery,
    bool? isActive,
    int? capacity,
    RoomClassification? classification,
    String? buildingAndFloor,
    bool? inActiveSemesterPool,
    List<String>? boundCourseCodes,
    Map<String, bool>? declaredWindowMatrix,
  }) =>
      TimetableRoom(
        id: id,
        name: name ?? this.name,
        building: building ?? this.building,
        isLab: isLab ?? this.isLab,
        isGallery: isGallery ?? this.isGallery,
        isActive: isActive ?? this.isActive,
        capacity: capacity ?? this.capacity,
        classification: classification ?? this.classification,
        buildingAndFloor: buildingAndFloor ?? this.buildingAndFloor,
        inActiveSemesterPool: inActiveSemesterPool ?? this.inActiveSemesterPool,
        boundCourseCodes: boundCourseCodes ?? this.boundCourseCodes,
        declaredWindowMatrix:
            declaredWindowMatrix ?? this.declaredWindowMatrix,
      );
}

class TimetableFaculty {
  final String id;
  final String acronym;
  final String? fullName;
  final String? dept;
  final String? designation;
  final List<String> offDays;
  final bool isActive;
  final String? employmentType; // 'permanent' | 'adjunct'
  final bool? isSustAdjunctExplicit;
  final String? sustCompactnessMode; // 'before_break' | 'after_break' | 'either'
  final bool? isExternalGuestExplicit;
  final bool? hasExternalBlockExplicit;
  final Map<String, String> slotMatrix; // '$day:$slotIndex' -> 'available' | 'preferred_r8' | 'external_block_r4' | 'guest_window_r5'

  const TimetableFaculty({
    required this.id,
    required this.acronym,
    this.fullName,
    this.dept,
    this.designation,
    this.offDays = const [],
    this.isActive = true,
    this.employmentType,
    this.isSustAdjunctExplicit,
    this.sustCompactnessMode,
    this.isExternalGuestExplicit,
    this.hasExternalBlockExplicit,
    this.slotMatrix = const {},
  });

  factory TimetableFaculty.fromMap(Map<String, dynamic> m) {
    final rawMatrix = m['slot_matrix'] as Map?;
    final matrix = <String, String>{};
    if (rawMatrix != null) {
      for (final entry in rawMatrix.entries) {
        matrix[entry.key.toString()] = entry.value.toString();
      }
    }

    return TimetableFaculty(
      id: (m['id'] as String?) ?? '',
      acronym: (m['acronym'] as String?) ?? '',
      fullName: m['full_name'] as String?,
      dept: m['dept'] as String?,
      designation: m['designation'] as String?,
      offDays: ((m['off_days'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(),
      isActive: (m['is_active'] as bool?) ?? true,
      employmentType: m['employment_type'] as String?,
      isSustAdjunctExplicit: m['is_sust_adjunct'] as bool?,
      sustCompactnessMode: m['sust_compactness_mode'] as String?,
      isExternalGuestExplicit: m['is_external_guest'] as bool?,
      hasExternalBlockExplicit: m['has_external_block'] as bool?,
      slotMatrix: matrix,
    );
  }

  Map<String, dynamic> toMap() => {
        'acronym': acronym,
        'full_name': fullName,
        'dept': dept,
        'designation': designation,
        'off_days': offDays,
        'is_active': isActive,
        if (employmentType != null) 'employment_type': employmentType,
        if (isSustAdjunctExplicit != null)
          'is_sust_adjunct': isSustAdjunctExplicit,
        if (sustCompactnessMode != null)
          'sust_compactness_mode': sustCompactnessMode,
        if (isExternalGuestExplicit != null)
          'is_external_guest': isExternalGuestExplicit,
        if (hasExternalBlockExplicit != null)
          'has_external_block': hasExternalBlockExplicit,
        'slot_matrix': slotMatrix,
      };

  String get displayName =>
      (fullName != null && fullName!.isNotEmpty) ? fullName! : acronym;

  bool get isAdjunct =>
      employmentType == 'adjunct' ||
      (designation?.toLowerCase().contains('adjunct') ?? false) ||
      (fullName?.toLowerCase().contains('adjunct') ?? false);

  bool get isSustAdjunct =>
      isSustAdjunctExplicit ??
      (isAdjunct &&
          ((designation?.toLowerCase().contains('sust') ?? false) ||
              (fullName?.toLowerCase().contains('sust') ?? false) ||
              acronym == 'FK' ||
              acronym == 'NJ'));

  bool get isExternalGuest =>
      isExternalGuestExplicit ??
      ((dept != null && dept != 'CSE' && dept!.isNotEmpty) ||
          (designation?.toLowerCase().contains('guest') ?? false) ||
          (designation?.toLowerCase().contains('external') ?? false));

  bool get isPermanent =>
      employmentType == 'permanent' ||
      (employmentType == null && !isAdjunct && !isExternalGuest);

  bool get hasExternalBlock =>
      hasExternalBlockExplicit ??
      (acronym == 'MSA' || acronym == 'FA' || acronym == 'SH');

  int get assignedCoursesCount {
    if (acronym == 'MSA') return 4;
    if (acronym == 'FA') return 3;
    if (acronym == 'FK') return 2;
    if (acronym == 'NJ') return 2;
    if (acronym == 'SR') return 3;
    if (acronym == 'ZI') return 3;
    return isAdjunct ? 2 : 4;
  }

  String get r6TargetWorkingDays {
    if (isAdjunct) {
      if (assignedCoursesCount <= 2) return '2 Days';
      if (assignedCoursesCount == 3) return '3–4 Days';
      return '4–5 Days';
    }
    return '4–5 Days';
  }

  bool get isR7Violation {
    if (!isPermanent) return false;
    final count = offDays.length;
    // FAC-04: 2 weekly off-days for permanent faculty, 3 when authorized
    return count < 2 || count > 3;
  }

  TimetableFaculty copyWith({
    String? fullName,
    String? dept,
    String? designation,
    List<String>? offDays,
    bool? isActive,
    String? employmentType,
    bool? isSustAdjunctExplicit,
    String? sustCompactnessMode,
    bool? isExternalGuestExplicit,
    bool? hasExternalBlockExplicit,
    Map<String, String>? slotMatrix,
  }) =>
      TimetableFaculty(
        id: id,
        acronym: acronym,
        fullName: fullName ?? this.fullName,
        dept: dept ?? this.dept,
        designation: designation ?? this.designation,
        offDays: offDays ?? this.offDays,
        isActive: isActive ?? this.isActive,
        employmentType: employmentType ?? this.employmentType,
        isSustAdjunctExplicit:
            isSustAdjunctExplicit ?? this.isSustAdjunctExplicit,
        sustCompactnessMode: sustCompactnessMode ?? this.sustCompactnessMode,
        isExternalGuestExplicit:
            isExternalGuestExplicit ?? this.isExternalGuestExplicit,
        hasExternalBlockExplicit:
            hasExternalBlockExplicit ?? this.hasExternalBlockExplicit,
        slotMatrix: slotMatrix ?? this.slotMatrix,
      );
}

/// Every university rule the timetable engine obeys.
///
/// These used to be constants inside `solver.py` — a 14-week term, a 7:00pm
/// period that could never be used, a Friday-only period block, one batch per
/// term. The university changes all of them (summer vs winter timings,
/// bi- vs tri-semester), so they live here and reach the engine as data.
/// Changing them must never require a code change or a new build.
class TimetableSettings {
  final String? semesterLabel;
  final List<dynamic> periods;

  /// Days taught. Empty = the engine's Sun–Sat default; keep in step with
  /// [AppConstants.weekDays].
  final List<String> workingDays;

  /// Teaching weeks in the term. Converts a course's whole-term class count
  /// into the number of weekly sessions the routine must contain.
  final int weeksInTerm;

  /// Weekly classes every offering gets, overriding the per-course
  /// derivation `ceil(No. Of Classes / weeksInTerm)`.
  ///
  /// The department's rule is that every course meets exactly twice a
  /// week. Null or 0 restores the derived behaviour, where a course with a
  /// larger term total gets the extra weekly class it needs. A course that
  /// needs more than this rate is not fully taught, and the engine warns
  /// per offering with the number of classes lost.
  final int? fixedSessionsPerWeek;

  /// Periods unavailable on one specific day, e.g. `{'Friday': [4]}`.
  final Map<String, List<int>> blockedPeriods;

  /// Real periods that are held back unless [allowOnlinePeriods] is set —
  /// the department's 7:00pm "OL Class" slot.
  final List<int> onlinePeriods;
  final bool allowOnlinePeriods;

  /// Periods disabled on every day.
  final List<int> excludedPeriods;

  /// Batch → study semester. Empty falls back to counting down from the
  /// newest batch, which only holds with one intake per term.
  final Map<String, int> semesterMap;

  /// Legacy single-purpose flag, folded into [blockedPeriods] by the engine.
  final bool fridayNoP4;
  final String serviceScope;
  final Map<String, dynamic> weights;

  const TimetableSettings({
    this.semesterLabel,
    this.periods = const [],
    this.workingDays = const [],
    this.weeksInTerm = 14,
    this.fixedSessionsPerWeek = 2,
    this.blockedPeriods = const {},
    this.onlinePeriods = const [7],
    this.allowOnlinePeriods = false,
    this.excludedPeriods = const [],
    this.semesterMap = const {},
    this.fridayNoP4 = true,
    this.serviceScope = 'resource_only',
    this.weights = const {},
  });

  factory TimetableSettings.fromMap(Map<String, dynamic> m) =>
      TimetableSettings(
        semesterLabel: m['semester_label'] as String?,
        periods: (m['periods'] as List?) ?? const [],
        workingDays: _stringList(m['working_days']),
        weeksInTerm: (m['weeks_in_term'] as num?)?.toInt() ?? 14,
        fixedSessionsPerWeek: (m['fixed_sessions_per_week'] as num?)?.toInt(),
        blockedPeriods: _intListMap(m['blocked_periods']),
        onlinePeriods: _intList(m['online_periods'], fallback: const [7]),
        allowOnlinePeriods: (m['allow_online_periods'] as bool?) ?? false,
        excludedPeriods: _intList(m['excluded_periods']),
        semesterMap: _intMap(m['semester_map']),
        fridayNoP4: (m['friday_no_p4'] as bool?) ?? true,
        serviceScope: (m['service_scope'] as String?) ?? 'resource_only',
        weights: (m['weights'] as Map?)?.cast<String, dynamic>() ?? const {},
      );

  Map<String, dynamic> toMap() => {
        'id': 1,
        'semester_label': semesterLabel,
        'periods': periods,
        'working_days': workingDays.isEmpty ? null : workingDays,
        'weeks_in_term': weeksInTerm,
        'fixed_sessions_per_week': fixedSessionsPerWeek,
        'blocked_periods': blockedPeriods,
        'online_periods': onlinePeriods,
        'allow_online_periods': allowOnlinePeriods,
        'excluded_periods': excludedPeriods,
        'semester_map': semesterMap,
        'friday_no_p4': fridayNoP4,
        'service_scope': serviceScope,
        'weights': weights,
      };

  int weight(String key, int fallback) {
    final v = weights[key];
    return v is num ? v.toInt() : fallback;
  }

  TimetableSettings copyWith({
    String? semesterLabel,
    List<dynamic>? periods,
    List<String>? workingDays,
    int? weeksInTerm,
    int? fixedSessionsPerWeek,
    bool clearFixedSessionsPerWeek = false,
    Map<String, List<int>>? blockedPeriods,
    List<int>? onlinePeriods,
    bool? allowOnlinePeriods,
    List<int>? excludedPeriods,
    Map<String, int>? semesterMap,
    bool? fridayNoP4,
    String? serviceScope,
    Map<String, dynamic>? weights,
  }) =>
      TimetableSettings(
        semesterLabel: semesterLabel ?? this.semesterLabel,
        periods: periods ?? this.periods,
        workingDays: workingDays ?? this.workingDays,
        weeksInTerm: weeksInTerm ?? this.weeksInTerm,
        fixedSessionsPerWeek: clearFixedSessionsPerWeek
            ? null
            : (fixedSessionsPerWeek ?? this.fixedSessionsPerWeek),
        blockedPeriods: blockedPeriods ?? this.blockedPeriods,
        onlinePeriods: onlinePeriods ?? this.onlinePeriods,
        allowOnlinePeriods: allowOnlinePeriods ?? this.allowOnlinePeriods,
        excludedPeriods: excludedPeriods ?? this.excludedPeriods,
        semesterMap: semesterMap ?? this.semesterMap,
        fridayNoP4: fridayNoP4 ?? this.fridayNoP4,
        serviceScope: serviceScope ?? this.serviceScope,
        weights: weights ?? this.weights,
      );

  /// Why this period list cannot be saved, or null when it is usable.
  ///
  /// The engine trusts these boundaries completely — it schedules into them and
  /// writes them straight into `routines` — so a typo here becomes a wrong
  /// class time for every student. Checked before the row reaches Postgres.
  static String? validatePeriods(List<dynamic> periods) {
    final maps = periods.whereType<Map>().toList();
    if (maps.isEmpty) return 'Add at least one class period.';

    final seen = <int>{};
    int? prevEnd;
    for (final p in maps) {
      final idx = (p['idx'] as num?)?.toInt();
      if (idx == null || idx < 1) return 'Every period needs a number.';
      if (!seen.add(idx)) return 'Period $idx appears more than once.';

      final start = _minutes(p['start']);
      final end = _minutes(p['end']);
      if (start == null || end == null) {
        return 'Period $idx has a time that cannot be read. Use HH:MM.';
      }
      if (end <= start) {
        return 'Period $idx ends before it starts.';
      }
      if (prevEnd != null && start < prevEnd) {
        return 'Period $idx starts before the previous one ends.';
      }
      prevEnd = end;
    }
    return null;
  }

  static int? _minutes(dynamic v) {
    final parts = v?.toString().split(':') ?? const [];
    if (parts.length < 2) return null;
    final h = int.tryParse(parts[0]);
    final m = int.tryParse(parts[1]);
    if (h == null || m == null || h > 23 || m > 59) return null;
    return h * 60 + m;
  }

  static List<String> _stringList(dynamic v) =>
      v is List ? [for (final e in v) e.toString()] : const [];

  static List<int> _intList(dynamic v, {List<int> fallback = const []}) {
    if (v is! List) return fallback;
    return [
      for (final e in v)
        if (e is num) e.toInt() else int.tryParse(e.toString()) ?? -1,
    ]..removeWhere((e) => e < 0);
  }

  static Map<String, List<int>> _intListMap(dynamic v) {
    if (v is! Map) return const {};
    return {
      for (final entry in v.entries)
        entry.key.toString(): _intList(entry.value),
    };
  }

  static Map<String, int> _intMap(dynamic v) {
    if (v is! Map) return const {};
    final out = <String, int>{};
    for (final entry in v.entries) {
      final n = entry.value is num
          ? (entry.value as num).toInt()
          : int.tryParse(entry.value.toString());
      if (n != null) out[entry.key.toString()] = n;
    }
    return out;
  }
}

/// One faculty member's relationship to one course.
///
/// This is a check on the **distribution**, not an instruction to the solver.
/// The workbook names the teacher for every offering and the engine's CP-SAT
/// model only chooses (day, period) — it never picks a teacher. So this cannot
/// stop the scheduler assigning the wrong person; it catches a distribution
/// row that gives a course to someone who is not qualified for it, before the
/// routine can be published.
///
/// [priority] orders the courses a teacher prefers (1 = most preferred). It is
/// stored for preference-ordering and reporting; nothing optimises against it
/// while teacher identity comes from the workbook.
class TimetableCourseEligibility {
  final String id;
  final String acronym;
  final String courseCode;
  final bool isEligible;
  final int? priority;

  const TimetableCourseEligibility({
    required this.id,
    required this.acronym,
    required this.courseCode,
    this.isEligible = true,
    this.priority,
  });

  factory TimetableCourseEligibility.fromMap(Map<String, dynamic> m) =>
      TimetableCourseEligibility(
        id: m['id'] as String,
        acronym: (m['acronym'] as String?) ?? '',
        courseCode: (m['course_code'] as String?) ?? '',
        isEligible: (m['is_eligible'] as bool?) ?? true,
        priority: (m['priority'] as num?)?.toInt(),
      );

  Map<String, dynamic> toMap() => {
        'acronym': acronym,
        'course_code': courseCode,
        'is_eligible': isEligible,
        'priority': priority,
      };

  TimetableCourseEligibility copyWith({bool? isEligible, int? priority}) =>
      TimetableCourseEligibility(
        id: id,
        acronym: acronym,
        courseCode: courseCode,
        isEligible: isEligible ?? this.isEligible,
        priority: priority ?? this.priority,
      );
}
