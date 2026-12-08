// `notify` (API Part 3 §13.2). Everything lives in handler.ts so it can be tested.
import { serve } from "../_shared/http.ts";
import { handler, options } from "./handler.ts";

serve(options, handler);
