import { useEffect } from "react";
import { Trees } from "lucide-react";
import { useRetiroStatus } from "./hooks/useRetiroStatus";
import { useWeatherWarnings } from "./hooks/useWeatherWarnings";
import { StatusCard } from "./components/StatusCard";
import { Footer } from "./components/Footer";
import { SuruAd } from "./components/SuruAd";
import { getTranslations } from "./i18n";
import type { RetiroStatus } from "./types";
import type { Locale } from "./i18n";
import { resolvePrimaryStatus } from "./utils/primaryStatus";
import { useParkSchedule, type PageTiming } from "./hooks/useParkSchedule";
import type { ParkHoursInfo } from "./utils/parkHours";

export interface AppProps {
  initialData: RetiroStatus | null;
  locale: Locale;
  initialHours: ParkHoursInfo;
  fixedHours?: boolean;
  timing?: PageTiming;
}

function App({ initialData, locale, initialHours, fixedHours, timing }: AppProps) {
  const schedule = useParkSchedule(initialHours, timing, fixedHours);
  const { parkHours } = schedule;
  const reading = parkHours.period === initialHours.period ? initialData : null;
  const { data, previous } = useRetiroStatus(reading, schedule, timing);
  const weatherWarnings = useWeatherWarnings(schedule);
  const t = getTranslations(locale);
  const { theme } = resolvePrimaryStatus(data?.code, parkHours.state);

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
          previous={previous}
          weatherWarnings={weatherWarnings}
          parkHours={parkHours}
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
