// Entry point for `affiliate-click`: everything testable lives in handler.ts.
import { serve } from "../_shared/http.ts";
import { handler, options } from "./handler.ts";

serve(options, handler);
