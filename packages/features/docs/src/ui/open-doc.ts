import { createContext } from "react";

/** Opens a document of the vault on screen, for what is not in the list of them, such as the Dream window. */
export const OpenDoc = createContext<(id: string, title: string) => void>(() => {});
