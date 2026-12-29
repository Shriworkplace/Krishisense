#ifndef KRISHISENSE_WATER_BALANCE_H
#define KRISHISENSE_WATER_BALANCE_H

#include <cmath>
#include <string>

namespace krishisense {

static constexpr double SQM_PER_ACRE = 4046.8564224;
static constexpr const char* RULE_VERSION = "ks-cpp-1.0.0";

struct DailyBalanceOutput {
  double starting_deficit_mm;
  double etc_mm;
  double effective_rain_mm;
  double net_irrigation_mm;
  double closing_deficit_mm;
  double excess_water_mm;
  double taw_mm;
  double raw_mm;
};

struct DecisionInputs {
  bool has_active_season;
  bool is_planned;
  bool is_closed;
  bool crop_profile_approved;
  bool soil_profile_approved;
  bool has_starting_balance;
  bool has_settling_irrigation;
  bool has_unresolved_duplicate_run;
  bool has_failed_contact_probe;
  bool has_remaining_adequate_coverage;
  bool readings_stale;
  bool forecast_fresh;
  bool has_feasible_power_window;
  double taw_mm;
  double raw_mm;
  double shortage_mm;
  double trigger_fraction_of_raw;
  double expected_rain_mm_48h;
  double rain_deferral_coverage_ratio;
};

inline double compute_taw_mm(double thickness_m, double fc, double wp) {
  if (thickness_m <= 0.0 || fc <= wp) return 0.0;
  return (fc - wp) * thickness_m * 1000.0;
}

inline double hargreaves_et0_mm_day(double t_min_c, double t_max_c, double lat_deg, int day_of_year) {
  if (t_max_c < t_min_c) return 0.0;
  const double pi = 3.14159265358979323846;
  const double phi = lat_deg * pi / 180.0;
  const double dr = 1.0 + 0.033 * std::cos(2.0 * pi * day_of_year / 365.0);
  const double delta = 0.409 * std::sin(2.0 * pi * day_of_year / 365.0 - 1.39);
  double ws_arg = -std::tan(phi) * std::tan(delta);
  if (ws_arg < -1.0) ws_arg = -1.0;
  if (ws_arg > 1.0) ws_arg = 1.0;
  const double ws = std::acos(ws_arg);
  const double ra_mj = (24.0 * 60.0 / pi) * 0.0820 * dr *
                       (ws * std::sin(phi) * std::sin(delta) +
                        std::cos(phi) * std::cos(delta) * std::sin(ws));
  const double ra_mm = std::max(0.0, ra_mj * 0.408);
  const double t_mean = (t_min_c + t_max_c) / 2.0;
  return std::max(0.0, 0.0023 * (t_mean + 17.8) * std::sqrt(t_max_c - t_min_c) * ra_mm);
}

inline DailyBalanceOutput step_daily_balance(
    double starting_deficit_mm,
    double et0_mm,
    double kc,
    double effective_rain_mm,
    double net_irrigation_mm,
    double taw_mm,
    double raw_mm) {
  const double etc = et0_mm * kc;
  double closing = starting_deficit_mm + etc - effective_rain_mm - net_irrigation_mm;
  double excess = 0.0;
  if (closing < 0.0) {
    excess = -closing;
    closing = 0.0;
  } else if (closing > taw_mm) {
    closing = taw_mm;
  }
  return {starting_deficit_mm, etc, effective_rain_mm, net_irrigation_mm, closing, excess, taw_mm, raw_mm};
}

inline const char* evaluate_decision_code(const DecisionInputs& in) {
  if (!in.has_active_season && !in.is_planned && !in.is_closed) return "setup_required";
  if (in.is_planned) return "upcoming_sowing";
  if (in.is_closed) return "season_closed";
  if (in.has_settling_irrigation) return "irrigation_recorded";

  if (in.has_unresolved_duplicate_run || in.readings_stale ||
      (in.has_failed_contact_probe && !in.has_remaining_adequate_coverage) ||
      !in.crop_profile_approved || !in.soil_profile_approved || !in.has_starting_balance ||
      in.taw_mm <= 0.0 || in.raw_mm <= 0.0 || in.trigger_fraction_of_raw <= 0.0) {
    return "check_the_field";
  }

  const double trigger_mm = in.raw_mm * in.trigger_fraction_of_raw;
  if (in.shortage_mm < trigger_mm) return "water_not_needed_today";

  if (in.forecast_fresh && in.rain_deferral_coverage_ratio > 0.0 &&
      in.expected_rain_mm_48h >= in.shortage_mm * in.rain_deferral_coverage_ratio) {
    return "wait_for_rain";
  }
  return "water_needed_today";
}

}  // namespace krishisense

#endif
