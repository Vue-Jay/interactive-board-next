// Compile-time test channel; the web alias also opens the correct isolated APK.
declare const __LEKTRUS_KEEP_TRIAL_ORIGIN__: boolean;
export const BEGET_NATIVE_APK = typeof __LEKTRUS_BEGET_APK__ !== "undefined" && __LEKTRUS_BEGET_APK__;
export const BEGET_WEB_ORIGIN = typeof __LEKTRUS_KEEP_TRIAL_ORIGIN__ !== "undefined" && __LEKTRUS_KEEP_TRIAL_ORIGIN__ && typeof window!=="undefined" && window.location.hostname==="lectrus.ru";
export const NATIVE_LINK_SCHEME = BEGET_NATIVE_APK || BEGET_WEB_ORIGIN ? "ru.lektrus.board.beget" : "ru.lektrus.board";
export const NATIVE_PUBLIC_ORIGIN = BEGET_NATIVE_APK ? "https://lectrus.ru" : "https://lektrus.ru";
