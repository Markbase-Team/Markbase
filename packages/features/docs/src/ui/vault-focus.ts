// Which vault the person is in, shared by the surfaces that follow it: the
// documents surface writes it as the vault switcher changes, and the
// Connections page reads it, so moving between the two keeps the same vault.

/** localStorage: the vault last focused on this device. */
export const FOCUS_KEY = "mb:focusedVault";

/** The signed-in person's own vaults. */
export const VAULTS_URL = "/api/v1/vaults";
