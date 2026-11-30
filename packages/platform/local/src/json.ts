// The shape of an agent's config file: any JSON value, mostly not ours. The
// installers in this package merge into these files and must keep every
// setting and hook they did not write.

export { isJsonObject, type Json, type JsonObject } from "@markbase/shared/json";
