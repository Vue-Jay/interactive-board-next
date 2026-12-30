// Match the exact public test origin even in an older/misconfigured web build.
export const BEGET_NATIVE_APK = typeof __LEKTRUS_BEGET_APK__ !== "undefined" && __LEKTRUS_BEGET_APK__;
export const isBegetPublicOrigin = (origin:string) => origin === "https://lectrus.ru" || origin === "https://www.lectrus.ru";
export const BEGET_WEB_ORIGIN = typeof window!=="undefined" && isBegetPublicOrigin(window.location.origin);
export const NATIVE_LINK_SCHEME = BEGET_NATIVE_APK || BEGET_WEB_ORIGIN ? "ru.lektrus.board.beget" : "ru.lektrus.board";
export const NATIVE_PUBLIC_ORIGIN = BEGET_NATIVE_APK || BEGET_WEB_ORIGIN ? "https://lectrus.ru" : "https://lektrus.ru";
