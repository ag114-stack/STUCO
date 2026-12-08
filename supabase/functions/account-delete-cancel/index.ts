// `account-delete-cancel`: starts the function. Everything testable lives in handler.ts.
import { serve } from "../_shared/http.ts";
import { handler, options } from "./handler.ts";

serve(options, handler);
