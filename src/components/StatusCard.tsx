import { Info, AlertTriangle, Clock } from "lucide-react";
import type {
  RetiroStatus,
  WeatherWarningSignal,
} from "../types";
import type { Translations } from "../i18n";
import {
  resolveClosureAdvisory,
  type ClosureAdvisoryState,
} from "../utils/closureAdvisory";
import { checkTime } from "../utils/checkTime";
import { formatIncidentHours } from "../utils/incidentHours";
import { resolveParkHours, type ParkHoursInfo } from "../utils/parkHours";
import { resolvePrimaryStatus, statusHeadline } from "../utils/primaryStatus";

const pillClasses = "flex items-center gap-3 bg-black/20 rounded-xl px-5 py-4";

interface StatusCardProps {
  checking?: boolean;
  data: RetiroStatus | null;
  previous: RetiroStatus | null;
  weatherWarnings: WeatherWarningSignal;
  parkHours: ParkHoursInfo;
  t: Translations;
}

function historicalStatus(previous: RetiroStatus, t: Translations) {
  const hours = resolveParkHours(new Date(previous.updated_at));
  return statusHeadline(resolvePrimaryStatus(previous.code, hours.state).variant, t);
}

function LastCheck({ reading, t }: { reading: RetiroStatus; t: Translations }) {
  const { updated_at } = reading;
  return (
    <>
      {t.lastChecked} · <time dateTime={updated_at}>{checkTime.format(new Date(updated_at))}</time>
    </>
  );
}

export function StatusCard({
  checking,
  data,
  previous,
  weatherWarnings,
  parkHours,
  t,
}: StatusCardProps) {
  const { theme, variant } = resolvePrimaryStatus(data?.code, parkHours.state);
  let description: string;
  const observations = data?.observations?.trim();
  let advisoryState: ClosureAdvisoryState = "none";

  if (!data) {
    description = checking ? "" : t.unavailable.description;
  } else if (variant === "night") {
    description = t.parkHoursClosedForNight;
  } else {
    description = t.status[data.code].description;
    if (data.incidents && data.code >= 5) {
      const hours = formatIncidentHours(data.incidents);
      description = t.closureWithHours.replace("{hours}", () => hours);
    }
    advisoryState = resolveClosureAdvisory(data.code, weatherWarnings).state;
  }

  let advisoryText: string | null = null;

  if (advisoryState === "likely_closed_now") {
    advisoryText = `${t.likelyClosedNowDescription} ${t.likelyClosedNowAlert}`;
  } else if (advisoryState === "warning_soon") {
    advisoryText = `${t.warningSoonDescription} ${t.warningSoonAlert}`;
  } else if (advisoryState === "closing_later_today") {
    advisoryText = `${t.closingLaterTodayDescription} ${t.closingLaterTodayAlert}`;
  }

  let parkHoursPillText: string | null = null;
  if (parkHours.state === "closing_soon") {
    parkHoursPillText = t.parkHoursClosingSoon.replace("{time}", parkHours.closeTime);
  }

  // Regular schedule shown in every status state so visitors searching for the
  // park's hours always find them on the page (the live status above stays the
  // source of truth for whether it's actually open right now).
  const parkHoursRegularText = t.parkHoursRegular
    .replace("{open}", parkHours.openTime)
    .replace("{close}", parkHours.closeTime);

  return (
    <main
      className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:p-8"
    >
      {/* Keep time-sensitive answers and history out of search snippets. */}
      <div data-nosnippet style={{ color: theme.detailColor ?? theme.textColor }}>
        <div
          className="flex flex-col items-center text-center max-w-2xl"
          role="status"
          aria-live="polite"
        >
          {/* Big Status Text */}
          <h1
            className="font-black leading-none tracking-tighter text-center w-full"
            style={{
              color: theme.textColor,
              fontSize: data ? "clamp(3.5rem, 18vw, 10rem)" : "clamp(2rem, 12vw, 5rem)",
              minWidth: "min(90vw, 800px)",
            }}
          >
            {checking ? (
              <>
                <span className="requires-js">{t.checking}</span>
                <noscript>{t.enableJavaScript}</noscript>
              </>
            ) : statusHeadline(variant, t)}
          </h1>

          {/* Description Section */}
          <div className="mt-6 flex flex-col items-center gap-2">
            {description && <p className="text-xl sm:text-2xl font-medium">{description}</p>}

            <p className={`flex items-center gap-1.5 text-base sm:text-lg font-medium${data ? " opacity-90" : ""}`}>
              <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
              {parkHoursRegularText}
            </p>

            {data?.source_updated_at && (
              <p>{t.incidentDate} · {data.source_updated_at}</p>
            )}
            {data?.incidents && data.code <= 4 && (
              <p>{t.incidentHours} · {formatIncidentHours(data.incidents)}</p>
            )}

            {data?.reopening_guidance === 1 && (
              <p className="text-lg font-medium">{t.reopeningInspections}</p>
            )}

            {data?.reopening_guidance === 2 && (
              <p className="text-lg font-medium">
                {observations ? t.reopeningObservations : t.reopeningMissingObservations}
              </p>
            )}
            {observations && (
              <div className="mt-2 flex items-start gap-2 bg-white/10 rounded-lg p-4">
                <Info className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-left whitespace-pre-line" lang="es">{observations}</p>
              </div>
            )}
          </div>

          {/* Error link to official site */}
          {!data && (
            <a
              href="https://www.madrid.es/portales/munimadrid/es/Estado-de-cierre-y-apertura-de-algunos-parques-en-Madrid/?vgnextchannel=4c18253045318710VgnVCM2000001f4a900aRCRD&vgnextoid=51c3fb4f3f2cc710VgnVCM1000001d4a900aRCRD"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 underline text-lg hover:decoration-2"
            >
              {t.checkOfficialSite}
            </a>
          )}

          {/* Predictive closure advisory - only when park is still shown as open/restricted (codes 1-4) */}
          {data && advisoryText && data.code >= 1 && data.code <= 4 && (
            <a
              href="https://x.com/MADRID"
              target="_blank"
              rel="noopener noreferrer"
              className={`mt-6 ${pillClasses} hover:bg-black/30 transition-colors`}
            >
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <span className="text-lg font-medium">{advisoryText}</span>
            </a>
          )}

          {/* Park hours pill - only when park is not already weather-closed (codes 1-4) */}
          {data && parkHoursPillText && data.code >= 1 && data.code <= 4 && (
            <div className={`mt-4 ${pillClasses}`}>
              <Clock className="w-6 h-6 shrink-0" />
              <span className="text-lg font-medium">{parkHoursPillText}</span>
            </div>
          )}

          {/* Context note when active warning may predate official park feed updates */}
          {data && advisoryState === "likely_closed_now" && data.code <= 4 && (
            <p className="mt-3 text-sm opacity-80">
              {t.adjustedStatusNote}
            </p>
          )}

          {/* Timestamps */}
          {data && (
            <p className="mt-4 text-sm opacity-80">
              <LastCheck reading={data} t={t} />
            </p>
          )}
        </div>

        {/* Keep history accessible without announcing an old answer as current. */}
        {previous && (
          <aside className="mt-6 text-center">
            <p className="font-semibold">{t.previousStatus} · {historicalStatus(previous, t)}</p>
            <p>
              <LastCheck reading={previous} t={t} />
            </p>
          </aside>
        )}
      </div>
    </main>
  );
}
