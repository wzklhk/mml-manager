export const development = import.meta.env.DEV || document.documentElement.dataset.environment === "development";
export const storageKey = (key: string) => (development ? "mml-manager:development:" + key : key);
