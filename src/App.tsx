import { useState, useEffect } from "react";
import { Trees } from "lucide-react";
import { useRetiroStatus } from "./hooks/useRetiroStatus";
import { useWeatherWarnings } from "./hooks/useWeatherWarnings";
import { StatusCard } from "./components/StatusCard";
import { Footer } from "./components/Footer";
import { SuruAd } from "./components/SuruAd";
import { STATUS_THEMES, ERROR_THEME, NIGHT_THEME } from "./types";
import { getTranslations } from "./i18n";
import type { RetiroStatus } from "./types";
import type { Locale } from "./i18n";
import { resolvePrimaryStatus } from "./utils/primaryStatus";
import { resolveParkHours, type ParkHoursInfo } from "./utils/parkHours";

export interface AppProps {
  initialData: RetiroStatus | null;
  locale: Locale;
  initialHours: ParkHoursInfo;
  fixedHours?: boolean;
}

export function pageTheme(data: RetiroStatus | null, hours: ParkHoursInfo) {
  if (!data) return ERROR_THEME;
  if (hours.state === "closed_for_night" && data.code <= 4) return NIGHT_THEME;
  return STATUS_THEMES[resolvePrimaryStatus(data.code).themeCode];
}

function useParkHours(initial: ParkHoursInfo, fixed?: boolean) {
  const [hours, setHours] = useState(initial);
  useEffect(() => {
    if (fixed) return;
    // Hydrate with the server's schedule, then catch a boundary crossed in
    // transit. Align future checks to the minute, including after a tab sleeps.
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      const now = new Date();
      setHours(resolveParkHours(now));
      timer = window.setTimeout(update, 60_000 - (now.getTime() % 60_000));
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [fixed]);
  return hours;
}

function App({ initialData, locale, initialHours, fixedHours }: AppProps) {
  const { data, loading, error, isOffline, lastChangedAt, lastCheckedAt } = useRetiroStatus(initialData);
  const weatherWarnings = useWeatherWarnings();
  const parkHours = useParkHours(initialHours, fixedHours);
  const t = getTranslations(locale);
  const theme = pageTheme(data, parkHours);

  // Update theme-color meta tag for mobile browsers
  useEffect(() => {
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', theme.bgColor);
    }
    document.body.style.backgroundColor = theme.bgColor;
  }, [theme.bgColor]);

  return (
    <div
      className="min-h-screen flex flex-col relative"
      style={{ backgroundColor: theme.bgColor }}
    >

      {/* Main Content Container */}
      <div className="relative z-10 flex flex-col min-h-screen">
        {/* Header */}
        <header
          className="pt-8 pb-4 px-6 text-center"
          style={{ color: theme.textColor }}
        >
          <div className="inline-flex items-center gap-2">
            <Trees className="w-5 h-5" />
            <h2 className="text-lg sm:text-xl font-semibold tracking-wide">
              {t.headerTitle}
            </h2>
          </div>
        </header>

        {/* Main Status Card */}
        <StatusCard
          data={data}
          loading={loading}
          error={error}
          isOffline={isOffline}
          weatherWarnings={weatherWarnings}
          parkHours={parkHours}
          lastChangedAt={lastChangedAt}
          lastCheckedAt={lastCheckedAt}
          t={t}
        />

        {/* Footer */}
        <Footer textColor={theme.textColor} t={t} />

        {/* Advertisement, fixed to the bottom of the viewport */}
        <SuruAd locale={locale} />
      </div>
    </div>
  );
}

export default App;
