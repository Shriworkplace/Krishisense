# MaatiPulse

Mobile-first HTML implementation plan for one private farm

**Selected design: Option C, local and remote monitoring with automatic synchronization.**

At the farm, connect the phone to the ESP32's protected Wi-Fi and open its local page. At home or college, open the private web dashboard. Both show the time the sensor took the reading, the time of the last successful sync and any pending actions. The controller can work without internet. A remote phone can only see what reached the server.

**Scope.** One owner, one farm, optional plots within that farm and as many crop seasons as needed. No public registration, farmer directory, other farms' data or district comparisons. The only external farm-related feed needed for forecast features is the weather for your location.

**First hardware choice.** Use the farm's existing internet-connected Wi-Fi if available. Otherwise leave a powered cellular Wi-Fi router with coverage and an active data plan at the farm for unattended uploads. A phone hotspot works for testing while the phone is present. If it leaves with you, the ESP32 keeps logging locally but remote updates stop.

## 1. The first decision on the phone

The owner opens Today and sees one answer in their chosen language. The next line explains what caused that answer and when the evidence was collected. Water quantity and pump time appear only when the system has enough information to calculate them.

| Main message | When to show it | What the farmer can do |
| --- | --- | --- |
| Water needed today | The verified root zone balance calls for irrigation and an approved rain deferral does not apply | Review quantity and available hours, then record actual irrigation |
| Water not needed today | Valid readings and the balance put the crop below its watering trigger | See when the field will be checked again |
| Wait for rain | A fresh forecast meets the approved rain rule and waiting will not exceed the stress limit | See the expected rain, deadline and next check |
| Check the field | Required evidence is missing, stale, contradictory or unreliable | See the exact cause and open the relevant form or sensor check |
| Irrigation recorded | A new run is awaiting reconciliation or the soil is still settling | Review the recorded amount and next reading time |

**First release.** Build one HTML interface for your farm, delivered from the controller locally and over HTTPS remotely. The remote version supports installation as a web app. Support real manual records, verified imports and ESP32 measurements. The app can advise and record. The farmer operates the pump. A phone tap must never be interpreted as proof that water reached the field.

**First useful milestone.** On a clean installation, create a real field, record its crop and sowing date, enter a field observation and record an actual watering. Reopen the app offline and recover the same entries. If no sensor is connected, say so. This milestone is usable before the hardware or agronomic rules are approved.

**What the numbers mean.** Soil moisture means measured water content at a specified depth. Available root zone water is an estimate of what the crop can use. Groundwater depth and tank level are separate measurements. Never use one as a substitute for another.

## Contents

1. [The first decision on the phone](#1-the-first-decision-on-the-phone)
2. [What to keep from the supplied resources](#2-what-to-keep-from-the-supplied-resources)
3. [System architecture](#3-system-architecture)
4. [Mobile screens and navigation](#4-mobile-screens-and-navigation)
5. [Setup and real data collection](#5-setup-and-real-data-collection)
6. [ESP32, weather and field data](#6-esp32-weather-and-field-data)
7. [Water advice and scheduling engine](#7-water-advice-and-scheduling-engine)
8. [Fertilizer and seasonal crop care](#8-fertilizer-and-seasonal-crop-care)
9. [Database design](#9-database-design)
10. [API and data exchange](#10-api-and-data-exchange)
11. [Offline operation, alerts and protection](#11-offline-operation-alerts-and-protection)
12. [Build structure and deployment](#12-build-structure-and-deployment)
13. [Delivery sequence](#13-delivery-sequence)
14. [Verification and release gates](#14-verification-and-release-gates)
15. [Technical references](#15-technical-references)

## 2. What to keep from the supplied resources

Use the recordings as the farmer workflow and the files as design and engineering references. Build one application with one calculation engine.

| Resource | Keep | Change before use |
| --- | --- | --- |
| Short WhatsApp recording | The direct water needed or water not needed opening | Also support rain deferral and insufficient evidence |
| Long WhatsApp recording | ESP32 monitoring, multiple crops on your own land, daily inputs, crop age, seven-day weather, alerts and bag quantities | The current requirement rules out the assumed readings suggested in the recording |
| farmer_app_final.html | Today, water, nitrogen, comparison, sensors, language selection and read aloud | Remove generated readings, fixed dates, fabricated history, fixed pump and energy values, static nutrient values and icon-only actions. A passed due date cannot mark fertilizer as applied |
| smart-farm-dashboard.html | Two probe depths, air and soil conditions, crop stages, device diagnostics and weather | Replace the arbitrary ESP address, simulated fallback, artificial rain, crack and pump buttons. Store real readings with timestamps and quality checks |
| index.html | Field settings, daily input import, water balance explanation, schedule comparison and seven-day planning | Remove the generated weather, season slider and prefilled rows. The linked engine.js is missing. Recover and review it or implement the tested calculation contract in section 7 |
| Smart-Irrigation-Combined.pptx | Low-cost hardware, timed flow, soil test, nutrition calendar and crop choices | Validate local doses and contact tests. Leave proposed disease and spray advice disabled |
| Self-Checking-Smart-Irrigation.pptx | Metered alternative, self-checking probes, estimator research, feeder windows and bench tests | Separate the metered hardware option from the basic build. Treat simulation results as research, never as farm performance |

No deployable ESP32 sketch, recorded sensor stream, verified field profile, soil report or actual pump calibration was supplied with these files. These are integration inputs, not reasons to delay the record keeping features.

## 3. System architecture

### Design for one owner

Use one set of HTML, CSS, JavaScript and translation files. Package a compact copy on the ESP32 and serve the same interface remotely. The ESP32 runs the validated farm calculations in C++ and stores the record of what actually happened. A small private FastAPI service with SQLite on persistent disk receives updates, stores a backup copy, retrieves weather and accepts remote entries. There is no separate multi-farm administration system.

```mermaid
flowchart TD
    S["Your field sensors"] --> C["ESP32 and local calculations"]
    C <-->|"Store events and decisions"| M["Local durable storage"]
    P["Phone at your farm"] <-->|"Protected local Wi-Fi"| C
    C <-->|"Controller initiates HTTPS sync"| A["Private FastAPI service"]
    W["Weather at your location"] --> A
    A <--> D["SQLite on persistent disk"]
    A <-->|"Owner sign in"| R["Phone away from your farm"]
    R <--> I["Cached snapshot and pending forms"]
```

### What you can do in each situation

| Situation | What the phone shows | What happens to new data |
| --- | --- | --- |
| At the farm, no internet | Direct readings, recent local history, crop stage and valid local advice | New observations and saved forms stay on the ESP32 until it reconnects |
| At home or college with both ends online | Latest synchronized readings, history, advice, weather and alerts | Remote entries return to the controller on its next successful exchange |
| Away, farm internet down | Last upload and its age. Once overdue, show Farm connection lost | The device keeps logging. Remote entries say Waiting for controller |
| Phone offline and out of farm Wi-Fi range | Previously cached remote snapshot if one exists, marked Offline | Store new forms on this phone until it reconnects and the app can sync |
| Controller loses power | Last known reading and time only. Never label it current | There is no sampling until power returns. Show a visible gap |
| Farm internet returns | Show Catching up until pending changes are reconciled | Retry automatically, deduplicate, recalculate and publish a fresh snapshot |

### Local access

Configure the ESP32 for simultaneous station and access point operation. Its station connects to the farm router. Its access point gives the nearby phone a protected local network even if the router is down. During setup, save two clearly labelled bookmarks, At farm and Away from farm. Show the local address on the setup card. The phone may ask whether to stay connected to Wi-Fi without internet.

Serve local assets and local API calls from the controller itself. Bundle fonts, styles, scripts and translations. Local operation must not require a cloud login, external script, public DNS or a working service worker. Pair the owner's phone during physical setup, protect the network with a unique passphrase, restrict local writes to an authenticated paired session and never reuse the remote password on a local page. Provision a trusted local HTTPS certificate during physical setup and verify the local address on the owner phone before enabling writes. If the phone cannot validate the local connection, offer read-only local monitoring and retain edits in the installed remote app until it can sync securely.

The hosted dashboard and the controller page are separate browser origins. They exchange records through the controller's sync process. Neither can read the other page's browser storage. Do not depend on automatic Wi-Fi switching or a remote web page calling a local HTTP address.

### Storage and calculation ownership

| Location | Store here | Recovery rule |
| --- | --- | --- |
| ESP32 flash | Compact site assets, configuration, calibration revisions, last clock state and checkpoints | Keep working settings through a reboot and report corruption |
| Local event log | Timestamped readings, entered work, advice revisions and unacknowledged uploads | Use a bounded wear-aware flash log or a microSD card after sizing the retention requirement |
| Remote service | Mirrored history, latest verified snapshot, remote changes awaiting delivery, weather and backup state | Keep a persistent volume and encrypted off-host backups. Never run the database on an ephemeral deployment disk |
| Owner's phone | Last remote snapshot, language and unsent entries in IndexedDB | Warn about pending work before clearing device data |

Use one writer for final farm decisions. The ESP32 applies reviewed rules and timestamps each result with the last event it used. The server mirrors that result. It may detect a missed upload or notify you of an expired result, but it cannot silently calculate a different irrigation instruction. The controller must hide unsupported advice if the initial balance, approved profile or necessary observations are missing. While these rules are being tested, enable measurement and record keeping only.

Keep a verified local clock for long outages. If the board can reboot without network time, add a battery-backed real-time clock or require a time check after power loss. With uncertain dates, retain event order and suspend time-sensitive calculations until corrected.

**Proposed pilot timings.** Sample every 15 minutes, sync promptly after a reading and check for remote changes every five minutes while connected. Flag stale sensor readings after two missed sample intervals and flag a lost link separately after missed sync attempts. Refresh a visible remote page every minute. Fetch weather every three hours and expire forecast-dependent advice after six hours without a successful refresh. These settings are adjustable. The contact test has its own validated schedule.

### Automatic synchronization

1. Append every local event to durable storage before showing Saved at farm. Identify device events by controller identifier, persistent boot identifier and sequence. Give every manual entry a unique identifier that survives retries.
2. The ESP32 opens an authenticated outbound HTTPS exchange with the private service. No public port or inbound connection to the ESP32 is required. Include the last applied server cursor, device clock status and unsent events.
3. The server validates each event, commits accepted events before acknowledging them and returns pending owner entries, revised settings and fresh weather. Return per-event errors. A repeated successful request must have the same effect as its first submission.
4. The controller persists returned changes before advancing the cursor. Match overlapping irrigation records by event and run references. Ask the owner to resolve ambiguous overlaps or competing setting changes. Suspend affected advice while a conflict is unresolved.
5. Recalculate affected days from a checkpoint. Send the resulting decision and the identifiers of the changes applied. Only then show Synced on the remote dashboard. Never replace a newer capture with an older one merely because it arrived last.
6. Retry failures with increasing delays and a maximum interval. Keep unacknowledged events through power loss. Expose queue capacity, last successful upload and any missing interval. When the log fills, warn the owner and record gaps rather than silently overwriting pending work.

A remote entry can remain pending while the controller is disconnected. The local page must display the last time it received remote changes. If water was applied during an outage, confirm the local record before acting on advice. Never treat pending remote entries as completed pump operations.

## 4. Mobile screens and navigation

Use five text tabs at the bottom. Keep connection mode, measurement time, last sync and language near the top. Hide field selection if there is only one field. Put frequent actions within thumb reach. On wider screens use the same content in two columns.

| Tab | First content | Actions and details |
| --- | --- | --- |
| Today | Decision, field, crop, data age and reason | Why this advice, Record irrigation, Remind me later, Cannot irrigate, Read aloud, alerts and weather |
| Water | Available water, shortage, probe readings and next watering window | Log rain or water, see pump time and remaining volume, inspect seven-day schedule, water history and comparison |
| Crop | Crop day, observed or estimated stage and next task | Record a stage, review sowing and harvest window, open soil report, fertilizer plan and application history |
| Sensors | Latest values by depth and contact status | Inspect trends, quality, device health, last upload, calibration and repair instructions |
| Records | Dated field work and changes | Filter by season and event type, correct entries, compare seasons, import or export CSV and open field settings |

With multiple plots, the field selector opens My fields for this farm only. Show each field's crop, current decision and last update. Include Add field and Start new season. Switching fields must cancel older requests and clear the previous field's decision immediately.

### Interaction rules

- Use words for all buttons and states. Use no emojis, pictograms, decorative symbols, icon-only buttons or color-only meanings. Use full unit names in farmer-facing text and short unit codes only in technical details and exports.
- Start at a phone width of 320 CSS pixels. Use one column, at least 16 pixel body text, 48 pixel touch targets, visible focus, high contrast and room for enlarged text. Test at double text size and with the keyboard open.
- Display seven days as dated rows on a phone. Show the minimum and maximum temperature, chance of rain, expected amount and proposed task. Never require hovering, dragging a chart or horizontal scrolling to read a decision.
- Give every trend an equivalent list with dates and values. Break the line at missing readings. Summarize above the chart in ordinary language. Display actual readings separately from the calculated root zone estimate.
- Localize every message, input error, alert, date and spoken summary in English, Marathi and Hindi. Use human-reviewed translations, a language switch with written names, and the correct document language. Read aloud only on request when an appropriate voice is available.
- Acknowledge, Remind me later and Cannot irrigate change the task status only. Cannot irrigate captures a reason and offers the next feasible window. Record irrigation opens an actual entry form. Show Saved on this phone until the API confirms it.
- Show an alert on Today before a lower priority task. If a probe fails, explain which depth failed, what to inspect and how to request a recheck. Avoid technical codes on the first screen.

## 5. Setup and real data collection

### First visit

1. Choose language, pair the controller locally and set the time zone. Enable the private remote link using a single owner sign-in. Ask for a confirmed location only to retrieve weather. Allow manual location entry without GPS permission. Do not prefill coordinates from the prototypes.
2. Create each field with a name, measured area and unit. Split independently watered zones into separate records. Record soil type, depth, known restrictions and any laboratory water retention values. Use measurements from this plot.
3. Start a season with crop, variety, sowing date, season, method and planting conditions. Support timely wheat, late wheat, gram or chickpea, and irrigated cotton first. Distinguish planned, active and closed seasons. Preserve earlier seasons.
4. Add the soil report date, source, sample depth, nutrient names, values and exact units. Record the recommended dose separately. Accept partial reports and let the farmer return later.
5. Add irrigation method, measured discharge and measurement date, application efficiency if verified, power availability by weekday and any runtime limits. Store area served per run. A flow measurement may be entered as a known collected volume and elapsed time.
6. Use a short-lived code to link the controller to the private service. Confirm the plot, channels and depths. Allow manual monitoring with pairing deferred if hardware is unavailable.
7. Review readiness separately for monitoring, water advice, pump duration and fertilizer planning. Each missing requirement links directly to its form.

### Routine farmer entries

| Entry | Required information | Result |
| --- | --- | --- |
| Irrigation | Field, date, area served and a measured volume, applied depth or duration with verified flow | Store actual water and its measurement method. Allow duration alone as an incomplete record |
| Rain | Observation interval, amount and gauge or observer | Update observed rainfall. Explicitly distinguish confirmed zero from unknown |
| Crop observation | Date, observed stage or field condition, optional note | Compare observed progress with the expected stage and flag differences |
| Fertilizer | Date, product, label composition, amount applied, area and linked task | Deduct actual nutrient contributions and retain partial applications |
| Soil or climate reading | Value, unit, time, source and depth where relevant | Keep manual readings separate from device readings |
| Power interruption | Actual stop time, reason and completed run segment | Recalculate the remaining requirement and future slots |

All forms start empty except confirmed settings, the selected field and editable current date. Use numeric keyboards, unit selectors, plain error text and an explicit Save action. Never assume a planned event happened.

## 6. ESP32, weather and field data

### Sensor contract

| Channel | Record | Rule for use |
| --- | --- | --- |
| Shallow and deep capacitive probes | Raw ADC reading, calibrated volumetric water content, depth and calibration revision | The dashboard proposes 15 and 45 centimetres. Confirm placement for each field and crop. Never display raw ADC as a percentage |
| Soil temperature and contact | DS18B20 temperature, baseline, rise, test time, probe association and result | A contact check applies only to the instrumented probe. A single thermometer cannot certify both depths |
| Air conditions | Shielded DHT22 temperature and relative humidity, sample time and coverage | Compute daily extremes only from sufficient valid observations. Flag incomplete days |
| Pump and water | Confirmed runtime, verified discharge, optional flow pulses or cumulative meter total | Label timed water as estimated. A relay state does not prove delivery |
| Device health | Last seen, clock quality, firmware, restart identifier, upload backlog, signal and supported battery telemetry | Show unavailable for channels the board does not measure |
| Optional extensions | Water table depth, tank level, electrical conductivity or dissolved solids, energy meter | Require dedicated real devices or dated manual readings. Do not infer these from soil moisture |

**Firmware tasks.** Separate sampling, quality checks, local storage, clock synchronization and upload retries. Store a persistent queue with a capacity chosen for the expected offline interval. Publish queue usage and record any lost interval. Treat a clock reset as unknown measurement time until reconciled. Never stamp all buffered readings with the time connectivity returned.

**Existing field names.** The dashboard expects `moist15`, `moist45`, `soilTemp`, `heatRise`, `airTemp` and `rh`. Add an adapter only after confirming units, timestamp and depth. Convert fractional moisture to display percent once. A record lacking device identity or time cannot support current advice.

**Contact validation.** Use separate states for untested, good contact, suspected gap and fault. Save the original reading even when excluding it from calculations. Establish the temperature response limits with controlled tests for each assembly. The HTML files use different heat cutoffs. Neither is a field-approved threshold. An unverified or failed contact test blocks use of that probe for automatic correction. Ask the farmer to inspect contact and retest. Acknowledging the alert does not restore trust.

**Calibration.** Record each sensor's raw output beside independent water content measurements in the actual soil over wetting and drying cycles. Keep the fitted relationship, valid range, residual error, date and reviewer. Compare against separate held-out measurements before activation. A replacement probe needs its own calibration.

### Weather service

The remote weather job uses the confirmed coordinates and time zone. It returns the forecast to the ESP32 on the next exchange. Query Open-Meteo for seven local dates using the forecast endpoint. Request `temperature_2m_min`, `temperature_2m_max`, `precipitation_probability_max`, `precipitation_sum` and `et0_fao_evapotranspiration`. Retain the source, retrieval time, valid date, units and provider attribution. Describe the probability as the day's highest hourly rain chance. It is different from expected rainfall depth.

- Refresh before the morning decision and periodically while the forecast is valid. Check response dates, array lengths, nulls and units. Use a configurable expiry and retry with backoff.
- On failure, keep the last successful forecast visibly dated. After expiry, suppress forecast-dependent recommendations. Never substitute sunny weather, zero rain or a repeated recent temperature.
- Use a rain gauge or confirmed farmer observation for the historical balance. Store modelled weather separately. A forecast never becomes observed rain simply because the day ended.
- Where the provider cannot supply a day, show Forecast unavailable for that row. Check provider terms and attribution before public or commercial release.

### Your farm history

Use your soil test, field measurements, planting date, chosen crop and reviewed crop parameters. Ask for location only to retrieve the selected forecast. If location is withheld, keep the app usable without the weather feed.

Compare your own previous seasons, plots or planned calendar with your actual work. Match crop and time period and show water per area, pumping hours, observation gaps and rainfall coverage. Leave comparisons empty until suitable records exist. No other farmer's information is collected.

## 7. Water advice and scheduling engine

Use one daily balance per independently irrigated zone. Store water depths in millimetres, area in square metres, root depth in metres, moisture as volumetric fractions, flow in litres per second and duration in seconds. Convert to acres, litres, cubic metres and hours for the farmer.

### Calculation sequence

1. **Check readiness.** Require an active season, approved crop and soil profile, valid starting balance and adequate observations for the interval. Initialize from a verified root zone moisture profile or a documented field capacity observation after drainage. Never initialize arbitrarily at full capacity.
2. **Find growth stage.** Count completed local calendar days since sowing, with sowing as day zero. For a planned crop show the sowing date instead of a negative age. Apply the reviewed stage schedule, interpolate crop coefficients through development and late season and update effective rooting depth. Retain farmer-confirmed stages and record why a schedule was changed. Treat harvest as an estimate until recorded.
3. **Estimate crop use.** Select a single approved reference evapotranspiration method for the period. For projections use the provider's forecast reference ET when available. For completed days use a verified station value or a validated FAO-56 temperature method. Multiply reference ET by the stage crop coefficient to obtain potential crop use. Mark stress-adjusted consumption separately when supported.
4. **Find available storage.** For each rooted layer subtract wilting point from field capacity, multiply by rooted thickness in metres and then by 1000. Sum these amounts to get total available water. Multiply by the approved depletion fraction to get readily available water. When roots expand, account for water in the new layer explicitly.
5. **Update the deficit.** Begin with the last reconciled shortage. Add crop water use. Subtract effective observed rain and net irrigation retained in the root zone. Account for runoff, drainage and upward movement only once. Constrain shortage to the available storage range and record excess water separately. If a major unmodelled process invalidates the estimate, request a field check.
6. **Cross-check the probes.** Estimate the shortage for each represented layer from field capacity minus calibrated water content, weighted by rooted thickness. Never average two arbitrary depths or extrapolate to unmeasured roots without an approved coverage model. Investigate large disagreements. Use trusted observations for correction only through a validated method.
7. **Choose the action.** Apply the review rules below. Store the reason, contributing observations, profile version, method, decision time, expiry and next check.
8. **Project seven days.** Copy the current state and advance the copy through the available forecast and power windows. Mark each entry as provisional. Only actual events change the historical balance. Recalculate after rain, irrigation, a corrected observation, a new forecast or a change of stage.

For the FAO-56 Hargreaves alternative, use equation 52 with daily temperature extremes, the mean temperature and extraterrestrial radiation for the latitude and day of year. Supply radiation as equivalent millimetres per day. Do not pass energy units directly. Validate locally against a reference series. For Penman-Monteith, document which inputs were measured or estimated. Do not combine two ET estimates for the same interval.

### Decision rules in priority order

| Condition | Result |
| --- | --- |
| Season missing, not yet sown or closed | Show setup, upcoming sowing or season summary |
| Required measurements unreliable, starting balance unknown, data stale or an unresolved duplicate run exists | Check the field. Name the missing evidence |
| A recent watering is not yet reflected in observations | Irrigation recorded. Wait for the configured settling interval and recheck |
| Below trigger and enough time remains to complete future watering | Water not needed today |
| Trigger reached or the last feasible start is approaching | Test whether waiting for rain is safe |
| Fresh expected effective rain meets the approved coverage rule before the stress deadline | Wait for rain. Set an expiry and request actual rain confirmation |
| Irrigation is due and the rain rule does not apply | Water needed today. If forecasting is unavailable, explicitly say rain was not evaluated |
| No feasible power window or insufficient delivery capacity | Preserve the water need, flag the scheduling conflict and ask the farmer to revise availability |

The self-checking deck proposes a trigger at 90 percent of readily available water depleted and a rain deferral when expected rain covers at least half the shortage. These are candidate parameters for local review. Do not enable them as universal defaults. Check the projected deficit during any delay and include forecast uncertainty. Recheck at the deadline even if the farmer did not open the app.

### How much and how long

| Output | Calculation |
| --- | --- |
| Water remaining | Total available water less current shortage, expressed as a depth and a share of storage |
| Net refill depth | Current shortage less the approved residual shortage, bounded below by zero and capped by allowed application depth |
| Gross applied depth | Net refill depth divided by verified application efficiency as a fraction |
| Litres for the selected area | Gross depth in millimetres multiplied by area in square metres |
| Cubic metres per acre | Gross depth in millimetres multiplied by 4.0468564224 |
| Pump time in hours | Total litres divided by measured litres per second, then divided by 3600 |
| Actual timed volume | Elapsed pumping seconds multiplied by verified flow. Label this an estimate |
| Metered volume | Difference between valid meter totals or calibrated pulse count, with resets detected |

Use 4046.8564224 square metres per acre. Never divide by unknown or zero flow. Allow a valid water decision without showing a duration when flow is missing. Without verified efficiency, display the net need only. Keep the initial depth and flow measurements with every result so future edits do not rewrite history.

### Electricity availability and pump safety

1. Store actual feeder availability, breaks and exceptions for each pump. Split overnight intervals at the local date boundary and merge overlaps.
2. Work backwards from the forecast stress deadline to identify the latest feasible start. Reserve only available slots and prevent overlapping assignments to a shared pump.
3. Split large jobs into segments within each window and any infiltration or runtime limits. Count only completed segments. Recheck the balance before every continuation and cancel unneeded water after verified rain.
4. If the remaining volume cannot fit, show hours still required and the shortfall. Never assume a fixed daily power allowance.

The basic hardware described in the combined deck has no flow meter. It can estimate water from time and measured discharge. It cannot verify no flow or stop precisely at a delivered volume. The metered variant can support those functions only after separate validation.

Keep all pump start endpoints absent in the first release. For a future control release require qualified installation, an independent physical stop, local runtime limits, flow and dry-run protection, controller-side authorization and safe behavior on power loss, reboot or communication failure. Never queue a start command offline. Have a qualified electrician and equipment supplier review the control system before energizing any pump.

## 8. Fertilizer and seasonal crop care

The farmer should see the product name, quantity for the selected area, full bags plus loose kilograms, timing, reason and remaining seasonal plan. The system calculates **nutrient accounted for in the plan**. It cannot measure the nitrogen currently left in the soil.

1. Store the Soil Health Card or laboratory result exactly as reported. Separate elemental nitrogen, phosphorus and potassium from oxide equivalents. Never turn a concentration into a hectare dose without the required soil information and a validated conversion.
2. Obtain a locally reviewed fertilizer recommendation for crop, variety, sowing window, irrigation status and soil report. Record the source and approval. Avoid double-adjusting a recommendation already corrected for soil fertility.
3. Scale the approved nutrient rate per hectare to the planted area in hectares. Split it by the approved stage schedule. Deduct actual nutrients already supplied by all recorded products and separately verified credits.
4. Read nitrogen, phosphate and potash fractions and bag weight from the real product label. For a reviewed DAP, MOP and urea plan, calculate DAP from the remaining phosphate requirement, then account for its nitrogen. Calculate MOP from remaining potash and urea from remaining nitrogen. Reject missing grades, impossible combinations or excess supply for review.
5. Divide the product mass by bag weight. Show the whole number of bags and the remainder in kilograms. Keep purchase rounding separate from application quantity. Record the applied amount even when it differs from the plan.
6. Select the earliest eligible date within the crop stage window using verified irrigation availability, soil condition, product instructions and forecast restrictions. Explain why a day was chosen. If no date qualifies, show the blocking reason. Never silently shift a missed dose into the next one.
7. Distinguish upcoming, due, deferred, partially applied, applied, skipped and overdue. Only a logged application can move a task to applied. Leaf colour concerns prompt a local review, not an automatic extra dose.

| Crop profile | Schedule to support after local review |
| --- | --- |
| Timely or late wheat | Separate profiles, basal nutrients and crown root irrigation and feeding reminders |
| Gram or chickpea | Basal requirement and observed flowering and pod formation checks. Any foliar treatment needs a separate approved prescription |
| Irrigated cotton | Basal requirement, split top dressings and crop stage confirmation |

The percentage adjustment for soil nitrogen in the combined deck, fixed fertilizer amounts in the HTML and suggested spray thresholds are unapproved. Preserve them in review notes only. Missing soil data should open Enter soil report or Record existing recommendation. No invented bag count should appear.

## 9. Database design

Use the following logical tables in a single private SQLite file on the remote host. Keep compact local events and checkpoints on the ESP32 instead of running a second SQL service there. Assign stable identifiers to every record. Store event time in UTC, original local date and field time zone, when each record arrived, who supplied it and its revision. Make missing values nullable with a reason. Store measured, entered, forecast, calculated and planned data separately.

| Tables | Essential fields and constraints |
| --- | --- |
| owner_settings | One private owner identity, time zone, language, optional weather location and paired device |
| fields, zones | Own field name, area, soil profile, pump assignment. Zone areas must be consistent with the field |
| seasons, stage_observations | Zone, crop, variety, sowing date, harvest date, stage, observation source. Prevent accidental overlap in a single managed zone |
| crop_profiles, soil_profiles | Source, date, units, stage lengths, root development, coefficients, field capacity, wilting point, depletion limits, version and reviewer |
| devices, assignments, probes, calibrations | Device identity, zone and effective dates, channel, depth, calibration range and revision, installation status |
| telemetry_batches, readings, contact_tests | Device, boot identifier, sequence, event time, channel, unit, raw and calibrated values, quality, reason and test identifier |
| weather_runs, forecast_days, rain_observations | Field, provider, issue or fetch time, valid date, expiry, temperatures, rain probability, depth, ET and provenance |
| pumps, flow_tests, power_windows | Pump, measured rate, method, test date, shared fields, allowed intervals, exceptions and limits |
| irrigation_events, run_segments | Zone, start and end, actual volume or duration, flow revision, method, meter references, confirmation and reconciliation status |
| soil_tests, nutrient_plans, products, applications | Report units, recommended rate, nutrient basis, stage, approval, label grade, bag mass and actual applied mass |
| daily_balances, decisions, plan_segments | Zone, local day, input references, starting and closing deficit, ET method, rule version, reasons, expiry and planned quantity |
| alerts, responses, delivery_attempts | Zone, type, priority, condition, first seen, due, deduplication key, status, resolution and delivery receipts |
| imports, audit_events, sync_changes | Actor, original source, changed record, old and new revision, reason, client mutation ID and sync cursor |

Index readings by zone, channel and observation time. Enforce one event per device, boot identifier and sequence, with unique channel entries within that event. Reject repeat identifiers carrying different content. Use one active published decision per zone and preserve replaced versions.

Store an event correction as a new revision. Route it through the controller to recompute the affected season from the earliest changed day forward. A farmer entry and a meter record for the same run describe one irrigation. Link them to one event, prefer the validated meter volume and retain the human note. Flag ambiguous matches for confirmation.

## 10. API and data exchange

Use a versioned remote JSON API under `/api/v1`. Generate an OpenAPI contract from the server validation models. Use ISO 8601 timestamps with offsets and explicit units. Return errors with a stable reason code, affected field and a suggested corrective action. The browser translates the message.

| Method and resource | Contract |
| --- | --- |
| GET and POST /fields | List plots within your farm or create an additional plot and its first zone |
| POST /zones/{id}/seasons | Validate area, crop and sowing date. Return setup readiness |
| POST /devices/claim | Consume a one-time code, bind the device and declare its supported channels |
| POST /device/sync | Accept observations, controller decisions and applied change IDs. Return durable receipts, errors, pending owner events, forecast and next cursor |
| GET /zones/{id}/today | Return field name, controller decision, sync status, evidence status, current readings, crop day, water summary, next task, update time and expiry |
| GET /zones/{id}/readings | Filter by channel, date range and quality. Return paginated measurements and optional aggregates |
| GET /zones/{id}/forecast | Return provider, valid dates, min and max temperatures, rain probability and amount, expiry and gaps |
| GET /zones/{id}/plan | Return seven dated water and nutrient tasks with conflicts, reasons and provisional status |
| POST /zones/{id}/observations | Record manual rain, moisture, stage or field observations with source and time |
| POST /zones/{id}/irrigations | Validate duration, rate, depth or meter volume, reconcile a possible duplicate and request recalculation |
| POST /zones/{id}/soil-tests | Preserve report, units and recommendation details. Return validation issues |
| GET /zones/{id}/nutrition and POST /zones/{id}/applications | Read an approved schedule or record actual product and quantity |
| GET /zones/{id}/history and GET /zones/{id}/compare | Return dated records, normalized totals, coverage and named comparison baseline |
| GET /alerts and POST /alerts/{id}/responses | List unresolved conditions and record acknowledgement, deferral or inability to act |
| POST /imports/validate and POST /imports/{id}/commit | Validate CSV without writing farm events. Commit only the confirmed, unchanged import |
| GET /zones/{id}/export and GET /sync/changes | Download authorized CSV or fetch incremental changes since a cursor |

Add owner-only maintenance routes for editing fields, archiving seasons, assigning devices and configuring pumps. Use revision checks on updates. Record the source and review date of approved agronomic rules. Do not add user roles or public registration. An authorized correction route requires a reason and prior revision.

### Controller API on the local network

Use the same view models with a smaller local route set. The local page reads `GET /local/status` for network and storage health, `GET /local/today` for the latest controller decision and `GET /local/readings` for recent observations. Use `POST /local/events` for paired owner entries on a trusted connection. Return a durable local receipt and sync state. Never send the controller's remote credential to the browser. Do not expose any pump controls.

### Minimum message definitions

**Device batch.** Require device identifier, firmware version, boot identifier, sequence, observed time, clock status and readings. Each reading carries channel, value, unit, probe identifier if applicable, calibration revision and quality. Contact results include probe identifier, test time, baseline, rise and verdict. Unavailable channels are omitted with a diagnostic reason.

**Today response.** Return a decision code, reason codes, generated time, valid until, field and season identifiers, observation references, observed moisture by depth, water remaining, shortage, net and gross depth, litres, runtime, forecast status, next check and required actions. Each unavailable result includes a reason. The phone renders these values without independently recalculating them.

**Farmer write.** Require a unique client mutation identifier, zone, season, event time, source and the type-specific values. Identical retries must return the original receipt. Reject changed payloads with a reused identifier. Show conflicts for correction instead of silently taking the latest edit.

### Import and export

Support the original daily import order from index.html. Prompt for a field, season and column mapping before processing files without headers.

```csv
date,minimum_air_temperature_c,maximum_air_temperature_c,rain_mm,irrigation_mm,soil_moisture_m3_per_m3
```

This is a header definition only. Require the user to specify probe depth, calibration and whether irrigation depth is gross or net. If these are unknown, preserve the rows as history but exclude ambiguous quantities from advice. Validate calendar dates, ordered minima and maxima, nonnegative water amounts, valid fractions, units, duplicate days, season boundaries and missing intervals. Never fill gaps automatically. Preview errors by row before committing. Detect repeat files by content and scope.

Export separate observations, water runs, fertilizer applications and decisions. Include field, dates, units, quality, revision and source. Protect spreadsheet readers from formula-like user-entered text. Record who exported the data.

## 11. Offline operation, alerts and protection

### Remote phone synchronization

1. Cache versioned HTML, CSS, JavaScript and language files using a service worker on HTTPS. Store private snapshots and pending forms in IndexedDB scoped to the signed-in account.
2. Write the farmer's action to the local queue before showing confirmation. Display unsynced counts and the last successful server time. If storage fails, show Save failed and preserve form contents.
3. Retry on opening the app, returning to the foreground, network recovery and manual Sync now. Do not depend on background sync support. Retain unacknowledged entries after an interrupted request.
4. On reconnection, upload pending actions, reconcile conflicts, download server changes and refresh Today. Suppress advice affected by an unsynced watering. Never replay a physical action.
5. When the selected field changes, partition caches by account, field and season. Warn before signing out with unsent records. Remove private cached information on completed sign out.

### Alert rules

| Condition | Farmer message and action | Clear when |
| --- | --- | --- |
| Missing or stale device | Readings overdue. Check the controller or enter a verified observation | A fresh valid device event arrives |
| Probe contact issue | Inspect soil contact at the named depth and retest | The affected probe passes the required check |
| Stress expected before power returns | Review available pump hours and update the next window | A feasible plan exists or the field is reassessed |
| Deferred for rain | Check actual rainfall by the displayed deadline | Observed rain has been entered and the plan recalculated |
| Fertilizer due | Review the product, area and eligible day | Confirmed application, documented skip or reviewed rescheduling |
| Weather missing | Forecast unavailable. Check the field before changing the plan | A valid forecast returns |

Detect stale data per channel using its configured sampling interval and maximum delay. Record the actual expiry. Deduplicate by field and active condition. Acknowledgement stops repeated reminders for the chosen interval but leaves the condition visible. Default to in-app messages. Use web push only after permission, with neutral lock-screen text and an in-app fallback. Run field checks on the controller and missed-sync checks on the server even when the phone is closed. Remote alerts for new field events require a working upload path.

### Access and recovery

- Allow one preconfigured owner identity for remote access. Disable public signup. Require a secure session for every private request and provide recovery for a lost phone. Lock the local interface to paired access.
- Issue unique, revocable device credentials scoped to device synchronization. Verify server certificates, limit payload sizes and rates, and audit pairing and reassignment. Store no device secrets in HTML or query strings.
- Restrict precise locations, soil reports and exports to authorized users. Request location only for the stated purpose. Share only necessary coordinates with the weather provider and keep secrets and exact coordinates out of ordinary logs.
- Protect form requests, render untrusted content as text, restrict cross-origin access, and keep private reports out of the public asset cache.
- Back up the database daily to separate protected storage. Test restoration before field rollout. Monitor last seen time, failed uploads, queue depth, stale decisions, missing weather days, failed alert delivery and backup age.

## 12. Build structure and deployment

Keep the three supplied HTML files unchanged as references outside the deployed web directory. Start with a clean page instead of copying the inline simulation scripts. Use small modules with these responsibilities.

| Path | Implementation |
| --- | --- |
| web/index.html | Accessible shell, navigation, field selection, main content and status announcements |
| web/styles | Mobile base styles, form controls, focus, language support and larger-screen layout |
| web/screens | Today, Water, Crop, Sensors, Records, onboarding and settings |
| web/data | API client, IndexedDB, pending writes, synchronization and account-scoped cache |
| web/locales | English, Marathi and Hindi text and speech resources |
| web/sw.js and web/manifest.webmanifest | Offline shell, update handling and install metadata |
| api/routes and api/schemas | Permissions, request validation and response definitions |
| firmware/domain | C++ crop stage, water balance, power schedule, nutrition and field alerts |
| api/jobs | Weather retrieval, upload health checks, backup and notification delivery |
| db/migrations | Schema, constraints, indexes and rule versioning. One settings record and no seeded readings |
| firmware/platform | Sampling, contact test, local app, persistent event log and HTTPS sync |
| tests and docs | Contract tests, approved reference calculations, bench protocol, operator guide and release checklist |

**Local development.** Keep one repository with the shared web assets, C++ controller build, pinned backend dependencies and database migrations. Use an empty SQLite file, a real ESP32 and the owner's real records. Keep credentials out of the repository. Use one backend process with short transactional writes on persistent storage.

**Deployment order.** Load the local interface and sampling firmware first. Disconnect the farm internet and check that a nearby phone can still view readings. Then deploy the small private service over HTTPS, set up owner access and backups, pair the controller and verify both directions of sync using a phone on mobile data. Keep older event formats readable during updates. Preserve unacknowledged records before changing firmware.

**Jobs.** The ESP32 checks coverage at each local day boundary and recalculates after material changes. The remote service refreshes weather, checks last contact, forwards notifications and backs up SQLite using a consistent snapshot. Test restoring from a backup without overwriting newer device data.

## 13. Delivery sequence

The schedule below is a planning estimate for a small team with web and firmware work running in parallel. Device procurement, local expert approval and a crop-season study have separate timelines.

| Stage | Work | Exit condition |
| --- | --- | --- |
| First working day | Build the mobile shell, language files, empty Today screen, field setup and offline manual record storage | A real field and irrigation entry survive a reload with no invented readings |
| Days two to four | Serve local HTML on the ESP32, capture real sensor events and implement local storage | The owner can read measurements locally with the router disconnected |
| Days five to seven | Add the private FastAPI service, SQLite backup, weather, remote login and two-way sync | Mobile data shows the same record once. Offline work catches up after reconnection |
| Week two | Implement crop stages, water balance, power windows, reasons and alerts | Independent calculations match recorded field inputs and missing evidence blocks unsupported advice |
| Week three | Add soil reports, product grades, bag conversions, calendar, comparisons and translated read aloud | The owner can trace each planned amount to its report, product and area |
| Week four | Test outages, access, performance, backups and hardware accuracy. Run advisory mode alongside farmer decisions | The release checklist passes for each enabled feature. Untested functions stay disabled |
| Field season | Compare actual irrigation, measured water, crop observations and errors with an agreed baseline | Keep a private season report with the measurement method, observation gaps and limitations |

For an overnight handoff, finish the first row and connect only data sources that actually work. A farmer-entered record is useful on its own. Leave the unconnected sensor screen empty with pairing instructions. Never present the first day build as an operational controller.

### Work ownership

- The web developer owns mobile forms, localization, accessible views and offline synchronization.
- The backend developer owns private access, event sync, weather, history, import validation, notification delivery and backups.
- The firmware developer owns sensor identity, calibration, local calculations, contact diagnostics, durable logging and measured delivery tests.
- The agricultural reviewer approves profiles, growth stage rules, rain deferral, nutrient rates and use limits. The farmer confirms field facts and tests whether the messages are understandable.

## 14. Verification and release gates

### Acceptance tests

| Test | Required result |
| --- | --- |
| Install with an empty database | No fake farm, crop, history, weather, chart points or numeric defaults. Setup is the first action |
| Record water offline and retry after a lost response | One run exists, one amount is counted and the phone shows the server receipt |
| Change fields during a slow request | No reading or advice from the earlier field appears in the new field |
| Disconnect the device while weather still works | Only the weather stays current. Moisture is dated or unavailable |
| Send an invalid, repeated or out-of-order event | Bad records cannot affect advice. Valid late records trigger controlled recomputation |
| Fail contact at one depth | Identify that probe, exclude its reading and suppress decisions without adequate remaining coverage |
| Compare confirmed zero rain with missing rain | Zero is counted as observed. Unknown remains unknown |
| Forecast expires while waiting | The app withdraws rain deferral and requests reassessment |
| Flow unknown or efficiency missing | No invented hours or gross dose. Valid independent information remains visible |
| Irrigation crosses midnight or power stops early | Count actual completed time once and reschedule only the remainder |
| Add a mixed nutrient product and a partial dressing | All nutrient contributions are counted once. Remaining bag quantity follows the actual grade and weight |
| Miss a fertilizer date | Task becomes overdue, never automatically completed |
| Close a season and sow a different crop | Previous records stay intact. The new season starts with its own setup requirements |
| Open the remote link without signing in | No reading or field detail is disclosed. A device credential cannot create an owner session |
| Turn off the farm router with the ESP32 still powered | The nearby paired phone can still open local Today. The remote snapshot ages and alerts identify the lost link |
| Enter a watering remotely while farm internet is down | Waiting for controller remains visible. Reconnection updates the balance once and returns an applied receipt |
| Reboot before receiving a server receipt | Recover pending events and resend without duplication. Check clock validity before making a decision |
| Restore internet with several days of data pending | Show catch-up status and preserve capture order. A stale forecast cannot suppress watering |
| Connect the owner's phone to cellular data away from farm Wi-Fi | The private dashboard refreshes without exposing any ESP32 port to the public internet |
| Test Marathi and Hindi on a small phone | All tasks work without clipped text, icons, horizontal scrolling or a required voice |
| Restore the backup on a clean environment | The same inputs and rule version reproduce the recorded decisions |

### Calculation checks before a pilot

Run automated checks with independently verified measurements and the original lab or field records. Verify that the area conversion preserves volume, changing flow changes duration without changing the required volume, and a confirmed irrigation reduces the shortage when water is retained. Check that splitting a run across windows preserves the total. Restoring the same database and rule version must reproduce the same decision. Confirm that product masses multiplied by their label fractions reconstruct the planned nutrient amounts within the recorded rounding tolerance.

### Bench and field validation

Adopt the presentations' test targets as proposed engineering gates, not performance claims. Freeze the test method and tolerances before collecting results.

1. **Contact test.** Compare full contact with controlled air gaps of 0.2, 0.5 and 1 millimetre in clay, ten repetitions per condition. Set the classification rule on separate calibration trials. Report false alarms and overlap on held-out trials. Keep contact-based rejection disabled if separation is unreliable.
2. **Cracking soil.** Test one-sided gaps and naturally drying clay. The proposed target is detection in at least eight of ten one-sided trials. Also report missed cracks and false positives.
3. **Moisture estimate.** Compare calibrated readings against independent tray water measurements over wetting and drying cycles. The proposed absolute error target is below 0.03 cubic metres per cubic metre. Define the aggregation method and examine bias at both depths.
4. **Water delivery.** Test measured discharge under representative conditions. The combined deck proposes timed estimates within ten percent of collected volume. The metered deck proposes a separate five percent target for repeated measured-volume stops. Test the latter on an isolated low-voltage bench rig before considering any field control.
5. **Learning algorithm.** Keep the proposed extended Kalman filter in shadow mode. Estimate shortage, sensor offset, gain and crop use factor on suitable recorded data. Check that there are enough independent observations to distinguish these quantities. Exclude bad contact and uncertain delivery. Compare with the simpler reviewed balance on a separate season before enabling corrections.
6. **Pilot.** Run alongside the farmer's decisions on your own documented plot. Review each disagreement. Compare actual water per area, time, missed alerts and crop observations for comparable plots or seasons on your farm. Never transfer claimed simulation savings into the dashboard.

### Decisions needed before field advice goes live

| Decision | Evidence required | Until resolved |
| --- | --- | --- |
| Probe placement and coverage | Documented soil layers, roots, installation and calibration | Show individual measurements only |
| Water deficit trigger and safe rain delay | Local review and recorded field comparisons | Monitoring and manual records only |
| Application efficiency and flow | Method review and measured discharge | Withhold unsupported refill or runtime |
| Fertilizer doses and timing | Current soil report, local prescription and actual labels | Record applications without a calculated dose |
| Metered control | Installed protection, measured tests and professional sign-off | Manual pump operation only |

## 15. Technical references

The recordings and supplied documents define the requested features. The sources below support implementation details. They do not validate a particular farmer's soil, schedule or equipment.

- [FAO Irrigation and Drainage Paper 56, chapter 3](https://www.fao.org/4/X0490E/x0490e07.htm) covers missing weather variables and the temperature-based alternative.
- [FAO chapter 6](https://www.fao.org/4/X0490E/x0490e0b.htm) explains crop coefficients and growth stages.
- [FAO chapter 8](https://www.fao.org/4/X0490E/x0490e0e.htm) defines root zone depletion, available water and the water balance.
- [Soil Health Card guidance](https://soilhealth.dac.gov.in/files/FAQ_Final_English.pdf) explains test results and recommendations.
- [Open-Meteo forecast API](https://open-meteo.com/en/docs) and [usage terms](https://open-meteo.com/en/terms) cover forecast variables, attribution and access.
- [Espressif HTTP client for ESP32](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/protocols/esp_http_client.html) describes device uploads and certificate verification.
- [MDN offline web application guidance](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Offline_and_background_operation) covers caching and offline synchronization.
- [Web Content Accessibility Guidelines 2.2](https://www.w3.org/TR/WCAG22/) supports mobile accessibility testing.
- [ESP32 Wi-Fi operating modes](https://docs.espressif.com/projects/esp-idf/en/latest/esp32/api-guides/wifi-driver/overview.html) explains simultaneous access point and station mode.
- [ESP32 HTTP server](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/protocols/esp_http_server.html) covers serving a local interface.
- [When to use SQLite](https://www.sqlite.org/whentouse.html) describes a small server using a local database file.
- [Browser background synchronization](https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API) explains why the phone also needs foreground retry.
