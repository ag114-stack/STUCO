// `redeem-swipe` entry point (API Part 2 §7.1). Everything testable is in handler.ts.
import { serve } from "../_shared/http.ts";
import { handler, options } from "./handler.ts";

serve(options, handler);
