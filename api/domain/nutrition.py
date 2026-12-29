"""Fertilizer nutrient accounting and DAP/MOP/Urea bag calculation engine.

Strictly follows Section 8:
- Never invents unapproved doses.
- Uses real label N-P2O5-K2O fractions and bag weight.
- Never marks a missed/overdue task as applied automatically.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class ProductLabel:
    name: str
    n_pct: float
    p2o5_pct: float
    k2o_pct: float
    bag_weight_kg: float


@dataclass(frozen=True)
class ProductAllocation:
    product_name: str
    required_kg: float
    bag_weight_kg: float
    full_bags: int
    loose_kg: float
    n_supplied_kg: float
    p2o5_supplied_kg: float
    k2o_supplied_kg: float


@dataclass(frozen=True)
class NutrientPlanResult:
    allocations: list[ProductAllocation]
    remaining_n_kg: float
    remaining_p2o5_kg: float
    remaining_k2o_kg: float
    issues: list[str]


def split_into_bags(mass_kg: float, bag_weight_kg: float) -> tuple[int, float]:
    if bag_weight_kg <= 0:
        raise ValueError("Bag weight must be positive.")
    if mass_kg <= 0:
        return 0, 0.0
    full_bags = int(mass_kg // bag_weight_kg)
    loose_kg = round(mass_kg - full_bags * bag_weight_kg, 2)
    if loose_kg >= bag_weight_kg - 1e-6:
        full_bags += 1
        loose_kg = 0.0
    return full_bags, loose_kg


def compute_applied_nutrients(
    *,
    amount_kg: float,
    n_pct: float,
    p2o5_pct: float,
    k2o_pct: float,
) -> tuple[float, float, float]:
    return (
        round(amount_kg * n_pct / 100.0, 3),
        round(amount_kg * p2o5_pct / 100.0, 3),
        round(amount_kg * k2o_pct / 100.0, 3),
    )


def calculate_dap_mop_urea_plan(
    *,
    area_ha: float,
    target_n_kg_ha: float,
    target_p2o5_kg_ha: float,
    target_k2o_kg_ha: float,
    already_applied_n_kg: float = 0.0,
    already_applied_p2o5_kg: float = 0.0,
    already_applied_k2o_kg: float = 0.0,
    dap: ProductLabel | None = None,
    mop: ProductLabel | None = None,
    urea: ProductLabel | None = None,
) -> NutrientPlanResult:
    """Solve remaining DAP -> MOP -> Urea requirements from real label grades."""
    issues: list[str] = []
    if area_ha <= 0:
        return NutrientPlanResult([], 0.0, 0.0, 0.0, ["invalid_area"])

    rem_n = max(0.0, target_n_kg_ha * area_ha - already_applied_n_kg)
    rem_p = max(0.0, target_p2o5_kg_ha * area_ha - already_applied_p2o5_kg)
    rem_k = max(0.0, target_k2o_kg_ha * area_ha - already_applied_k2o_kg)

    if target_n_kg_ha * area_ha < already_applied_n_kg - 0.01:
        issues.append("nitrogen_already_exceeds_target")
    if target_p2o5_kg_ha * area_ha < already_applied_p2o5_kg - 0.01:
        issues.append("phosphate_already_exceeds_target")
    if target_k2o_kg_ha * area_ha < already_applied_k2o_kg - 0.01:
        issues.append("potash_already_exceeds_target")

    allocations: list[ProductAllocation] = []

    if rem_p > 0.001:
        if dap is None or dap.p2o5_pct <= 0:
            issues.append("dap_label_grade_missing")
        else:
            dap_kg = rem_p / (dap.p2o5_pct / 100.0)
            n_sup, p_sup, k_sup = compute_applied_nutrients(
                amount_kg=dap_kg, n_pct=dap.n_pct, p2o5_pct=dap.p2o5_pct, k2o_pct=dap.k2o_pct
            )
            if n_sup > rem_n + 0.05:
                issues.append("dap_nitrogen_exceeds_remaining_nitrogen")
            full_bags, loose = split_into_bags(dap_kg, dap.bag_weight_kg)
            allocations.append(
                ProductAllocation(
                    product_name=dap.name,
                    required_kg=round(dap_kg, 2),
                    bag_weight_kg=dap.bag_weight_kg,
                    full_bags=full_bags,
                    loose_kg=loose,
                    n_supplied_kg=n_sup,
                    p2o5_supplied_kg=p_sup,
                    k2o_supplied_kg=k_sup,
                )
            )
            rem_p = max(0.0, rem_p - p_sup)
            rem_n = max(0.0, rem_n - n_sup)
            rem_k = max(0.0, rem_k - k_sup)

    if rem_k > 0.001:
        if mop is None or mop.k2o_pct <= 0:
            issues.append("mop_label_grade_missing")
        else:
            mop_kg = rem_k / (mop.k2o_pct / 100.0)
            n_sup, p_sup, k_sup = compute_applied_nutrients(
                amount_kg=mop_kg, n_pct=mop.n_pct, p2o5_pct=mop.p2o5_pct, k2o_pct=mop.k2o_pct
            )
            full_bags, loose = split_into_bags(mop_kg, mop.bag_weight_kg)
            allocations.append(
                ProductAllocation(
                    product_name=mop.name,
                    required_kg=round(mop_kg, 2),
                    bag_weight_kg=mop.bag_weight_kg,
                    full_bags=full_bags,
                    loose_kg=loose,
                    n_supplied_kg=n_sup,
                    p2o5_supplied_kg=p_sup,
                    k2o_supplied_kg=k_sup,
                )
            )
            rem_k = max(0.0, rem_k - k_sup)
            rem_n = max(0.0, rem_n - n_sup)
            rem_p = max(0.0, rem_p - p_sup)

    if rem_n > 0.001:
        if urea is None or urea.n_pct <= 0:
            issues.append("urea_label_grade_missing")
        else:
            urea_kg = rem_n / (urea.n_pct / 100.0)
            n_sup, p_sup, k_sup = compute_applied_nutrients(
                amount_kg=urea_kg, n_pct=urea.n_pct, p2o5_pct=urea.p2o5_pct, k2o_pct=urea.k2o_pct
            )
            full_bags, loose = split_into_bags(urea_kg, urea.bag_weight_kg)
            allocations.append(
                ProductAllocation(
                    product_name=urea.name,
                    required_kg=round(urea_kg, 2),
                    bag_weight_kg=urea.bag_weight_kg,
                    full_bags=full_bags,
                    loose_kg=loose,
                    n_supplied_kg=n_sup,
                    p2o5_supplied_kg=p_sup,
                    k2o_supplied_kg=k_sup,
                )
            )
            rem_n = max(0.0, rem_n - n_sup)

    return NutrientPlanResult(
        allocations=allocations,
        remaining_n_kg=round(rem_n, 3),
        remaining_p2o5_kg=round(rem_p, 3),
        remaining_k2o_kg=round(rem_k, 3),
        issues=issues,
    )


def evaluate_task_status(
    *,
    due_date_str: str | None,
    today_str: str,
    planned_mass_kg: float | None,
    applied_mass_kg: float,
    explicitly_skipped: bool = False,
    deferred: bool = False,
) -> str:
    """A passed due date moves a task to overdue, NEVER to applied."""
    if explicitly_skipped:
        return "skipped"
    if planned_mass_kg is not None and planned_mass_kg > 0:
        if applied_mass_kg >= planned_mass_kg - 0.01:
            return "applied"
        if applied_mass_kg > 0:
            return "partially_applied"
    elif applied_mass_kg > 0:
        return "partially_applied"

    if deferred:
        return "deferred"
    if due_date_str is None:
        return "upcoming"
    due = date.fromisoformat(due_date_str)
    today = date.fromisoformat(today_str)
    if today > due:
        return "overdue"
    if today == due:
        return "due"
    return "upcoming"
