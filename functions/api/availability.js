import { addDaysToDateStr, getChisinauNow, isValidDateStr } from "./utils/chisinau.js";
import { NO_STORE_HEADERS, jsonErr, jsonOk, readPositiveInt, sanitizeText } from "./utils/http.js";
import { computeDayAvailability, computeMonthSummary, getEligibleStaffForService } from "./utils/scheduling.js";

export async function onRequestGet({ request, env }) {
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const serviceId = readPositiveInt(url.searchParams.get("service_id"));
  const rawStaffId = url.searchParams.get("staff_id");
  const staffFilterId = rawStaffId && rawStaffId !== "all" && rawStaffId !== "any" ? readPositiveInt(rawStaffId) : null;
  const dateParam = sanitizeText(url.searchParams.get("date") || "", 16);
  const monthParam = sanitizeText(url.searchParams.get("month") || "", 10);

  if (!serviceId) {
    return jsonErr("Selectați un serviciu valid (service_id).", 400, NO_STORE_HEADERS);
  }

  try {
    const service = await env.DB.prepare(
      `SELECT id, category, name_ro, name_ru, name_en, duration_min, price_mdl, is_active
       FROM services
       WHERE id = ?1 AND is_active = 1`
    )
      .bind(serviceId)
      .first();

    if (!service) {
      return jsonErr("Serviciul selectat nu este activ sau nu există.", 404, NO_STORE_HEADERS);
    }

    const now = getChisinauNow();
    const maxDate = addDaysToDateStr(now.date, 90);

    if (monthParam) {
      const monthSummary = await computeMonthSummary(env.DB, {
        service,
        yearMonth: monthParam,
        staffFilterId,
      });
      const eligibleStaff = await getEligibleStaffForService(env.DB, service.id, null);
      return jsonOk(
        {
          timezone: "Europe/Chisinau",
          today: now.date,
          max_date: maxDate,
          service,
          eligible_staff: eligibleStaff,
          ...monthSummary,
        },
        200,
        NO_STORE_HEADERS
      );
    }

    const targetDate = dateParam || now.date;
    if (!isValidDateStr(targetDate)) {
      return jsonErr("Dată invalidă (format YYYY-MM-DD).", 400, NO_STORE_HEADERS);
    }
    if (targetDate > maxDate) {
      return jsonOk(
        {
          timezone: "Europe/Chisinau",
          date: targetDate,
          today: now.date,
          max_date: maxDate,
          service,
          slots: [],
          closed: false,
        },
        200,
        NO_STORE_HEADERS
      );
    }

    const [{ slots, closed }, eligibleStaff] = await Promise.all([
      computeDayAvailability(env.DB, {
        service,
        dateStr: targetDate,
        staffFilterId,
      }),
      getEligibleStaffForService(env.DB, service.id, null),
    ]);

    return jsonOk(
      {
        timezone: "Europe/Chisinau",
        date: targetDate,
        today: now.date,
        max_date: maxDate,
        service,
        eligible_staff: eligibleStaff,
        closed,
        slots,
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/availability", error: err?.message }));
    return jsonErr("Nu s-au putut calcula orele disponibile.", 500, NO_STORE_HEADERS);
  }
}
