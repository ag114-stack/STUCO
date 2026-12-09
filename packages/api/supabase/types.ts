
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "admin_users": {
                  Row: {
                    "active": boolean,"created_at": string,"role": Database["public"]['Enums']["admin_role"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"role": Database["public"]['Enums']["admin_role"],"user_id": string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"role"?: Database["public"]['Enums']["admin_role"],"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"affiliate_clicks": {
                  Row: {
                    "affiliate_offer_id": string,"city_id": string | null,"click_id": string,"commission_minor": number | null,"commission_status": string,"created_at": string,"currency": string | null,"id": string,"matched_at": string | null,"network_ref": string | null,"platform": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "affiliate_offer_id": string,"city_id"?: string | null,"click_id": string,"commission_minor"?: number | null,"commission_status"?: string,"created_at"?: string,"currency"?: string | null,"id"?: string,"matched_at"?: string | null,"network_ref"?: string | null,"platform"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "affiliate_offer_id"?: string,"city_id"?: string | null,"click_id"?: string,"commission_minor"?: number | null,"commission_status"?: string,"created_at"?: string,"currency"?: string | null,"id"?: string,"matched_at"?: string | null,"network_ref"?: string | null,"platform"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "affiliate_clicks_affiliate_offer_id_fkey"
      columns: ["affiliate_offer_id"]
isOneToOne: false
      referencedRelation: "affiliate_offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "affiliate_clicks_affiliate_offer_id_fkey"
      columns: ["affiliate_offer_id"]
isOneToOne: false
      referencedRelation: "v_public_affiliate_offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "affiliate_clicks_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "affiliate_clicks_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "affiliate_clicks_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"affiliate_offers": {
                  Row: {
                    "audience": Database["public"]['Enums']["audience"],"brand_name": string,"category_id": string | null,"code": string | null,"commission_note": string | null,"created_at": string,"created_by": string | null,"deleted_at": string | null,"description": string | null,"ends_at": string | null,"featured_weight": number,"id": string,"image_url": string | null,"network": string,"network_merchant_id": string | null,"starts_at": string,"status": Database["public"]['Enums']["content_status"],"terms": string | null,"title": string,"updated_at": string,"url_template": string
                  }
                  ComputedFields: never
                  Insert: {
                    "audience"?: Database["public"]['Enums']["audience"],"brand_name": string,"category_id"?: string | null,"code"?: string | null,"commission_note"?: string | null,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"description"?: string | null,"ends_at"?: string | null,"featured_weight"?: number,"id"?: string,"image_url"?: string | null,"network": string,"network_merchant_id"?: string | null,"starts_at"?: string,"status"?: Database["public"]['Enums']["content_status"],"terms"?: string | null,"title": string,"updated_at"?: string,"url_template": string
                  }
                  Update: {
                    "audience"?: Database["public"]['Enums']["audience"],"brand_name"?: string,"category_id"?: string | null,"code"?: string | null,"commission_note"?: string | null,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"description"?: string | null,"ends_at"?: string | null,"featured_weight"?: number,"id"?: string,"image_url"?: string | null,"network"?: string,"network_merchant_id"?: string | null,"starts_at"?: string,"status"?: Database["public"]['Enums']["content_status"],"terms"?: string | null,"title"?: string,"updated_at"?: string,"url_template"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "affiliate_offers_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    }
                  ]
                },"app_config": {
                  Row: {
                    "app": string,"maintenance_message": string | null,"maintenance_mode": boolean,"min_supported_version": string,"recommended_version": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "app": string,"maintenance_message"?: string | null,"maintenance_mode"?: boolean,"min_supported_version"?: string,"recommended_version"?: string,"updated_at"?: string
                  }
                  Update: {
                    "app"?: string,"maintenance_message"?: string | null,"maintenance_mode"?: boolean,"min_supported_version"?: string,"recommended_version"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"appeals": {
                  Row: {
                    "appellant_id": string,"appellant_type": string,"body": string,"created_at": string,"decided_at": string | null,"decision_at": string,"id": string,"outcome": string | null,"reply_due_at": string | null,"reviewer_id": string | null,"status": string,"subject_id": string,"subject_type": string,"submitted_at": string,"updated_at": string,"written_reply": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "appellant_id": string,"appellant_type": string,"body": string,"created_at"?: string,"decided_at"?: string | null,"decision_at": string,"id"?: string,"outcome"?: string | null,"reply_due_at"?: string | null,"reviewer_id"?: string | null,"status"?: string,"subject_id": string,"subject_type": string,"submitted_at"?: string,"updated_at"?: string,"written_reply"?: string | null
                  }
                  Update: {
                    "appellant_id"?: string,"appellant_type"?: string,"body"?: string,"created_at"?: string,"decided_at"?: string | null,"decision_at"?: string,"id"?: string,"outcome"?: string | null,"reply_due_at"?: string | null,"reviewer_id"?: string | null,"status"?: string,"subject_id"?: string,"subject_type"?: string,"submitted_at"?: string,"updated_at"?: string,"written_reply"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"actor_type": string,"after": Json | null,"at": string,"before": Json | null,"entity": string,"entity_id": string | null,"id": number,"ip_hash": string | null,"reason": string | null,"request_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"actor_type": string,"after"?: Json | null,"at"?: string,"before"?: Json | null,"entity": string,"entity_id"?: string | null,"id"?: never,"ip_hash"?: string | null,"reason"?: string | null,"request_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"actor_type"?: string,"after"?: Json | null,"at"?: string,"before"?: Json | null,"entity"?: string,"entity_id"?: string | null,"id"?: never,"ip_hash"?: string | null,"reason"?: string | null,"request_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"branches": {
                  Row: {
                    "address_line1": string,"address_line2": string | null,"address_verified": boolean,"banner_url": string | null,"billing_pending": boolean,"business_id": string,"city_id": string | null,"client_ref": string | null,"country_code": string,"created_at": string,"deleted_at": string | null,"google_place_id": string | null,"holiday_closures": (string)[],"id": string,"instagram": string | null,"location": unknown,"moved_at": string | null,"moved_from_business_id": string | null,"name": string,"opening_hours": NonNullable<Json>,"phone": string | null,"postcode": string,"radius_m": number,"short_description": string | null,"slug": string,"status": Database["public"]['Enums']["branch_status"],"timezone": string,"town": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "address_line1": string,"address_line2"?: string | null,"address_verified"?: boolean,"banner_url"?: string | null,"billing_pending"?: boolean,"business_id": string,"city_id"?: string | null,"client_ref"?: string | null,"country_code"?: string,"created_at"?: string,"deleted_at"?: string | null,"google_place_id"?: string | null,"holiday_closures"?: (string)[],"id"?: string,"instagram"?: string | null,"location": unknown,"moved_at"?: string | null,"moved_from_business_id"?: string | null,"name": string,"opening_hours"?: NonNullable<Json>,"phone"?: string | null,"postcode": string,"radius_m"?: number,"short_description"?: string | null,"slug": string,"status"?: Database["public"]['Enums']["branch_status"],"timezone"?: string,"town": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "address_line1"?: string,"address_line2"?: string | null,"address_verified"?: boolean,"banner_url"?: string | null,"billing_pending"?: boolean,"business_id"?: string,"city_id"?: string | null,"client_ref"?: string | null,"country_code"?: string,"created_at"?: string,"deleted_at"?: string | null,"google_place_id"?: string | null,"holiday_closures"?: (string)[],"id"?: string,"instagram"?: string | null,"location"?: unknown,"moved_at"?: string | null,"moved_from_business_id"?: string | null,"name"?: string,"opening_hours"?: NonNullable<Json>,"phone"?: string | null,"postcode"?: string,"radius_m"?: number,"short_description"?: string | null,"slug"?: string,"status"?: Database["public"]['Enums']["branch_status"],"timezone"?: string,"town"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "branches_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "branches_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "branches_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "branches_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "branches_moved_from_business_id_fkey"
      columns: ["moved_from_business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "branches_moved_from_business_id_fkey"
      columns: ["moved_from_business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"brand_deals": {
                  Row: {
                    "brand_name": string,"business_id": string | null,"city_id": string | null,"created_at": string,"created_by": string | null,"currency": string,"ends_at": string | null,"id": string,"in_kind_description": string | null,"kind": string,"notes": string | null,"starts_at": string | null,"status": string,"updated_at": string,"value_minor": number
                  }
                  ComputedFields: never
                  Insert: {
                    "brand_name": string,"business_id"?: string | null,"city_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"ends_at"?: string | null,"id"?: string,"in_kind_description"?: string | null,"kind": string,"notes"?: string | null,"starts_at"?: string | null,"status"?: string,"updated_at"?: string,"value_minor"?: number
                  }
                  Update: {
                    "brand_name"?: string,"business_id"?: string | null,"city_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"ends_at"?: string | null,"id"?: string,"in_kind_description"?: string | null,"kind"?: string,"notes"?: string | null,"starts_at"?: string | null,"status"?: string,"updated_at"?: string,"value_minor"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "brand_deals_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "brand_deals_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "brand_deals_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "brand_deals_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    }
                  ]
                },"business_mutes": {
                  Row: {
                    "business_id": string,"created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"user_id": string
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_mutes_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "business_mutes_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "business_mutes_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"business_users": {
                  Row: {
                    "analytics_id": string,"analytics_opt_in": boolean,"analytics_opt_in_at": string | null,"created_at": string,"email": string,"full_name": string,"phone": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analytics_id"?: string,"analytics_opt_in"?: boolean,"analytics_opt_in_at"?: string | null,"created_at"?: string,"email": string,"full_name": string,"phone"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "analytics_id"?: string,"analytics_opt_in"?: boolean,"analytics_opt_in_at"?: string | null,"created_at"?: string,"email"?: string,"full_name"?: string,"phone"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"businesses": {
                  Row: {
                    "allow_unconfirmed_location": boolean,"banner_url": string | null,"category_id": string | null,"client_ref": string | null,"created_at": string,"created_by": string | null,"default_check_method": Database["public"]['Enums']["check_method"],"default_redemption_mode": Database["public"]['Enums']["redemption_mode"],"deleted_at": string | null,"description": string | null,"display_name": string,"founding_partner": boolean,"founding_partner_discount_pct": number,"google_place_id": string | null,"home_city_id": string | null,"id": string,"instagram": string | null,"legal_name": string | null,"logo_url": string | null,"loyalty_enabled": boolean,"marketing_opt_out": boolean,"marketing_opt_out_at": string | null,"owner_approval_required": boolean,"owner_confirmed": boolean,"ownership_check_reason": string | null,"ownership_check_required": boolean,"phone": string | null,"plan": Database["public"]['Enums']["plan_code"],"plan_exception": boolean,"quality_standing": Database["public"]['Enums']["quality_standing"],"slug": string,"stamp_daily_limit": number | null,"stamp_gap_minutes": number,"stamps_per_scan_max": number,"status": Database["public"]['Enums']["business_status"],"stripe_customer_id": string | null,"submitted_at": string | null,"tags": (string)[],"tiktok": string | null,"trusted": boolean,"type": Database["public"]['Enums']["business_type"],"undo_window_minutes": number,"updated_at": string,"vat_number": string | null,"version": number,"website": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "allow_unconfirmed_location"?: boolean,"banner_url"?: string | null,"category_id"?: string | null,"client_ref"?: string | null,"created_at"?: string,"created_by"?: string | null,"default_check_method"?: Database["public"]['Enums']["check_method"],"default_redemption_mode"?: Database["public"]['Enums']["redemption_mode"],"deleted_at"?: string | null,"description"?: string | null,"display_name": string,"founding_partner"?: boolean,"founding_partner_discount_pct"?: number,"google_place_id"?: string | null,"home_city_id"?: string | null,"id"?: string,"instagram"?: string | null,"legal_name"?: string | null,"logo_url"?: string | null,"loyalty_enabled"?: boolean,"marketing_opt_out"?: boolean,"marketing_opt_out_at"?: string | null,"owner_approval_required"?: boolean,"owner_confirmed"?: boolean,"ownership_check_reason"?: string | null,"ownership_check_required"?: boolean,"phone"?: string | null,"plan"?: Database["public"]['Enums']["plan_code"],"plan_exception"?: boolean,"quality_standing"?: Database["public"]['Enums']["quality_standing"],"slug": string,"stamp_daily_limit"?: number | null,"stamp_gap_minutes"?: number,"stamps_per_scan_max"?: number,"status"?: Database["public"]['Enums']["business_status"],"stripe_customer_id"?: string | null,"submitted_at"?: string | null,"tags"?: (string)[],"tiktok"?: string | null,"trusted"?: boolean,"type"?: Database["public"]['Enums']["business_type"],"undo_window_minutes"?: number,"updated_at"?: string,"vat_number"?: string | null,"version"?: number,"website"?: string | null
                  }
                  Update: {
                    "allow_unconfirmed_location"?: boolean,"banner_url"?: string | null,"category_id"?: string | null,"client_ref"?: string | null,"created_at"?: string,"created_by"?: string | null,"default_check_method"?: Database["public"]['Enums']["check_method"],"default_redemption_mode"?: Database["public"]['Enums']["redemption_mode"],"deleted_at"?: string | null,"description"?: string | null,"display_name"?: string,"founding_partner"?: boolean,"founding_partner_discount_pct"?: number,"google_place_id"?: string | null,"home_city_id"?: string | null,"id"?: string,"instagram"?: string | null,"legal_name"?: string | null,"logo_url"?: string | null,"loyalty_enabled"?: boolean,"marketing_opt_out"?: boolean,"marketing_opt_out_at"?: string | null,"owner_approval_required"?: boolean,"owner_confirmed"?: boolean,"ownership_check_reason"?: string | null,"ownership_check_required"?: boolean,"phone"?: string | null,"plan"?: Database["public"]['Enums']["plan_code"],"plan_exception"?: boolean,"quality_standing"?: Database["public"]['Enums']["quality_standing"],"slug"?: string,"stamp_daily_limit"?: number | null,"stamp_gap_minutes"?: number,"stamps_per_scan_max"?: number,"status"?: Database["public"]['Enums']["business_status"],"stripe_customer_id"?: string | null,"submitted_at"?: string | null,"tags"?: (string)[],"tiktok"?: string | null,"trusted"?: boolean,"type"?: Database["public"]['Enums']["business_type"],"undo_window_minutes"?: number,"updated_at"?: string,"vat_number"?: string | null,"version"?: number,"website"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "businesses_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "businesses_home_city_id_fkey"
      columns: ["home_city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "businesses_home_city_id_fkey"
      columns: ["home_city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    }
                  ]
                },"campuses": {
                  Row: {
                    "created_at": string,"id": string,"location": unknown,"name": string,"radius_m": number,"status": Database["public"]['Enums']["campus_status"],"university_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"location": unknown,"name": string,"radius_m"?: number,"status"?: Database["public"]['Enums']["campus_status"],"university_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"location"?: unknown,"name"?: string,"radius_m"?: number,"status"?: Database["public"]['Enums']["campus_status"],"university_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campuses_university_id_fkey"
      columns: ["university_id"]
isOneToOne: false
      referencedRelation: "universities"
      referencedColumns: ["id"]
    }
                  ]
                },"case_messages": {
                  Row: {
                    "attachment_path": string | null,"author_id": string | null,"author_type": string,"body": string,"case_id": string,"created_at": string,"id": string,"visible_to": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attachment_path"?: string | null,"author_id"?: string | null,"author_type": string,"body": string,"case_id": string,"created_at"?: string,"id"?: string,"visible_to": string
                  }
                  Update: {
                    "attachment_path"?: string | null,"author_id"?: string | null,"author_type"?: string,"body"?: string,"case_id"?: string,"created_at"?: string,"id"?: string,"visible_to"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_messages_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    }
                  ]
                },"cases": {
                  Row: {
                    "assigned_admin": string | null,"branch_id": string | null,"business_deadline_at": string | null,"business_id": string,"business_marked_fixed_at": string | null,"business_notified_at": string | null,"business_reminded_24h_at": string | null,"business_reminded_44h_at": string | null,"business_replied_at": string | null,"closed_at": string | null,"created_at": string,"escalated_at": string | null,"id": string,"offer_id": string | null,"outcome": Database["public"]['Enums']["case_outcome"] | null,"priority": Database["public"]['Enums']["case_priority"],"reason": Database["public"]['Enums']["case_reason"],"report_count": number,"resolved_at": string | null,"resolved_by": string | null,"status": Database["public"]['Enums']["case_status"],"updated_at": string,"upheld": boolean | null
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_admin"?: string | null,"branch_id"?: string | null,"business_deadline_at"?: string | null,"business_id": string,"business_marked_fixed_at"?: string | null,"business_notified_at"?: string | null,"business_reminded_24h_at"?: string | null,"business_reminded_44h_at"?: string | null,"business_replied_at"?: string | null,"closed_at"?: string | null,"created_at"?: string,"escalated_at"?: string | null,"id"?: string,"offer_id"?: string | null,"outcome"?: Database["public"]['Enums']["case_outcome"] | null,"priority"?: Database["public"]['Enums']["case_priority"],"reason": Database["public"]['Enums']["case_reason"],"report_count"?: number,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["case_status"],"updated_at"?: string,"upheld"?: boolean | null
                  }
                  Update: {
                    "assigned_admin"?: string | null,"branch_id"?: string | null,"business_deadline_at"?: string | null,"business_id"?: string,"business_marked_fixed_at"?: string | null,"business_notified_at"?: string | null,"business_reminded_24h_at"?: string | null,"business_reminded_44h_at"?: string | null,"business_replied_at"?: string | null,"closed_at"?: string | null,"created_at"?: string,"escalated_at"?: string | null,"id"?: string,"offer_id"?: string | null,"outcome"?: Database["public"]['Enums']["case_outcome"] | null,"priority"?: Database["public"]['Enums']["case_priority"],"reason"?: Database["public"]['Enums']["case_reason"],"report_count"?: number,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["case_status"],"updated_at"?: string,"upheld"?: boolean | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "cases_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cases_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cases_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cases_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cases_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "cases_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cases_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"categories": {
                  Row: {
                    "active": boolean,"icon": string | null,"id": string,"name": string,"slug": string,"sort_order": number
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"icon"?: string | null,"id"?: string,"name": string,"slug": string,"sort_order"?: number
                  }
                  Update: {
                    "active"?: boolean,"icon"?: string | null,"id"?: string,"name"?: string,"slug"?: string,"sort_order"?: number
                  }
                  Relationships: [
                    
                  ]
                },"cities": {
                  Row: {
                    "centre": unknown,"country_code": string,"created_at": string,"currency": string,"founding_partner_places": number,"guarantee_applied_at": string | null,"guarantee_deadline": string | null,"guarantee_target": number | null,"id": string,"launch_at": string | null,"name": string,"partner_budget_pct": number,"published_launch_history": NonNullable<Json>,"slug": string,"status": Database["public"]['Enums']["city_status"],"student_population": number | null,"student_population_locked_at": string | null,"student_population_source": string | null,"timezone": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "centre"?: unknown,"country_code"?: string,"created_at"?: string,"currency"?: string,"founding_partner_places"?: number,"guarantee_applied_at"?: string | null,"guarantee_deadline"?: string | null,"guarantee_target"?: number | null,"id"?: string,"launch_at"?: string | null,"name": string,"partner_budget_pct"?: number,"published_launch_history"?: NonNullable<Json>,"slug": string,"status"?: Database["public"]['Enums']["city_status"],"student_population"?: number | null,"student_population_locked_at"?: string | null,"student_population_source"?: string | null,"timezone"?: string,"updated_at"?: string
                  }
                  Update: {
                    "centre"?: unknown,"country_code"?: string,"created_at"?: string,"currency"?: string,"founding_partner_places"?: number,"guarantee_applied_at"?: string | null,"guarantee_deadline"?: string | null,"guarantee_target"?: number | null,"id"?: string,"launch_at"?: string | null,"name"?: string,"partner_budget_pct"?: number,"published_launch_history"?: NonNullable<Json>,"slug"?: string,"status"?: Database["public"]['Enums']["city_status"],"student_population"?: number | null,"student_population_locked_at"?: string | null,"student_population_source"?: string | null,"timezone"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"consent_records": {
                  Row: {
                    "created_at": string,"document": string,"granted": boolean,"id": string,"source": string | null,"user_id": string | null,"version": string,"waitlist_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"document": string,"granted"?: boolean,"id"?: string,"source"?: string | null,"user_id"?: string | null,"version": string,"waitlist_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"document"?: string,"granted"?: boolean,"id"?: string,"source"?: string | null,"user_id"?: string | null,"version"?: string,"waitlist_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "consent_records_waitlist_id_fkey"
      columns: ["waitlist_id"]
isOneToOne: false
      referencedRelation: "waitlist"
      referencedColumns: ["id"]
    }
                  ]
                },"content_versions": {
                  Row: {
                    "before": Json | null,"change_size": string | null,"changed_by": string | null,"changed_fields": (string)[] | null,"created_at": string,"entity": string,"entity_id": string,"id": number,"reason": string | null,"snapshot": NonNullable<Json>,"source": Database["public"]['Enums']["change_source"],"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "before"?: Json | null,"change_size"?: string | null,"changed_by"?: string | null,"changed_fields"?: (string)[] | null,"created_at"?: string,"entity": string,"entity_id": string,"id"?: never,"reason"?: string | null,"snapshot": NonNullable<Json>,"source": Database["public"]['Enums']["change_source"],"version": number
                  }
                  Update: {
                    "before"?: Json | null,"change_size"?: string | null,"changed_by"?: string | null,"changed_fields"?: (string)[] | null,"created_at"?: string,"entity"?: string,"entity_id"?: string,"id"?: never,"reason"?: string | null,"snapshot"?: NonNullable<Json>,"source"?: Database["public"]['Enums']["change_source"],"version"?: number
                  }
                  Relationships: [
                    
                  ]
                },"domain_requests": {
                  Row: {
                    "created_at": string,"domain": string,"id": string,"requested_by": string | null,"resolved_at": string | null,"resolved_by": string | null,"status": string,"university_name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"domain": string,"id"?: string,"requested_by"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: string,"university_name": string
                  }
                  Update: {
                    "created_at"?: string,"domain"?: string,"id"?: string,"requested_by"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: string,"university_name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"event_branches": {
                  Row: {
                    "branch_id": string,"event_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"event_id": string
                  }
                  Update: {
                    "branch_id"?: string,"event_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_branches_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_branches_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "v_public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"event_interests": {
                  Row: {
                    "created_at": string,"event_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_interests_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_interests_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "v_public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_interests_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"events": {
                  Row: {
                    "address": string,"audience": Database["public"]['Enums']["audience"],"badge": Database["public"]['Enums']["event_badge"],"business_id": string | null,"created_at": string,"created_by": string | null,"deleted_at": string | null,"description": string,"edited_by_stuco": boolean,"ends_at": string,"id": string,"image_url": string | null,"last_edited_by": string | null,"linked_offer_id": string | null,"location": unknown,"partner_id": string | null,"starts_at": string,"status": Database["public"]['Enums']["content_status"],"terms": string | null,"title": string,"updated_at": string,"url": string | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "address": string,"audience"?: Database["public"]['Enums']["audience"],"badge": Database["public"]['Enums']["event_badge"],"business_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"description": string,"edited_by_stuco"?: boolean,"ends_at": string,"id"?: string,"image_url"?: string | null,"last_edited_by"?: string | null,"linked_offer_id"?: string | null,"location": unknown,"partner_id"?: string | null,"starts_at": string,"status"?: Database["public"]['Enums']["content_status"],"terms"?: string | null,"title": string,"updated_at"?: string,"url"?: string | null,"version"?: number
                  }
                  Update: {
                    "address"?: string,"audience"?: Database["public"]['Enums']["audience"],"badge"?: Database["public"]['Enums']["event_badge"],"business_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"description"?: string,"edited_by_stuco"?: boolean,"ends_at"?: string,"id"?: string,"image_url"?: string | null,"last_edited_by"?: string | null,"linked_offer_id"?: string | null,"location"?: unknown,"partner_id"?: string | null,"starts_at"?: string,"status"?: Database["public"]['Enums']["content_status"],"terms"?: string | null,"title"?: string,"updated_at"?: string,"url"?: string | null,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "events_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_linked_offer_id_fkey"
      columns: ["linked_offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "events_linked_offer_id_fkey"
      columns: ["linked_offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_linked_offer_id_fkey"
      columns: ["linked_offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_partner_id_fkey"
      columns: ["partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["id"]
    }
                  ]
                },"favourites": {
                  Row: {
                    "created_at": string,"event_id": string | null,"id": string,"offer_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id"?: string | null,"id"?: string,"offer_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string | null,"id"?: string,"offer_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "favourites_event_fk"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "favourites_event_fk"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "v_public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "favourites_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "favourites_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "favourites_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "favourites_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"feature_flags": {
                  Row: {
                    "description": string,"enabled": boolean,"key": string,"rollout": NonNullable<Json>,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "description": string,"enabled"?: boolean,"key": string,"rollout"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "description"?: string,"enabled"?: boolean,"key"?: string,"rollout"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"follows": {
                  Row: {
                    "branch_id": string | null,"business_id": string,"created_at": string,"id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id"?: string | null,"business_id": string,"created_at"?: string,"id"?: string,"user_id": string
                  }
                  Update: {
                    "branch_id"?: string | null,"business_id"?: string,"created_at"?: string,"id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "follows_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "follows_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "follows_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "follows_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "follows_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"fp_refund_eligibility": {
                  Row: {
                    "business_id": string,"city_id": string,"cleared_at": string | null,"flagged_at": string,"launch_at": string,"published_launch_at_purchase": string,"subscription_id": string,"updated_at": string,"window_closes_at": string,"window_opens_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"city_id": string,"cleared_at"?: string | null,"flagged_at"?: string,"launch_at": string,"published_launch_at_purchase": string,"subscription_id": string,"updated_at"?: string,"window_closes_at": string,"window_opens_at": string
                  }
                  Update: {
                    "business_id"?: string,"city_id"?: string,"cleared_at"?: string | null,"flagged_at"?: string,"launch_at"?: string,"published_launch_at_purchase"?: string,"subscription_id"?: string,"updated_at"?: string,"window_closes_at"?: string,"window_opens_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fp_refund_eligibility_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fp_refund_eligibility_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fp_refund_eligibility_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fp_refund_eligibility_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fp_refund_eligibility_subscription_id_fkey"
      columns: ["subscription_id"]
isOneToOne: true
      referencedRelation: "subscriptions"
      referencedColumns: ["id"]
    }
                  ]
                },"internal_notes": {
                  Row: {
                    "author_id": string | null,"body": string,"created_at": string,"entity": string,"entity_id": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string | null,"body": string,"created_at"?: string,"entity": string,"entity_id": string,"id"?: string
                  }
                  Update: {
                    "author_id"?: string | null,"body"?: string,"created_at"?: string,"entity"?: string,"entity_id"?: string,"id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"invoices": {
                  Row: {
                    "amount_due_minor": number,"amount_paid_minor": number,"amount_refunded_minor": number,"brand_deal_id": string | null,"business_id": string | null,"city_id": string | null,"created_at": string,"currency": string,"hosted_invoice_url": string | null,"id": string,"issued_at": string | null,"kind": string,"number": string | null,"paid_at": string | null,"pdf_url": string | null,"period_end": string | null,"period_start": string | null,"refunded_at": string | null,"status": string,"stripe_invoice_id": string,"subscription_id": string | null,"tax_minor": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_due_minor"?: number,"amount_paid_minor"?: number,"amount_refunded_minor"?: number,"brand_deal_id"?: string | null,"business_id"?: string | null,"city_id"?: string | null,"created_at"?: string,"currency"?: string,"hosted_invoice_url"?: string | null,"id"?: string,"issued_at"?: string | null,"kind": string,"number"?: string | null,"paid_at"?: string | null,"pdf_url"?: string | null,"period_end"?: string | null,"period_start"?: string | null,"refunded_at"?: string | null,"status": string,"stripe_invoice_id": string,"subscription_id"?: string | null,"tax_minor"?: number
                  }
                  Update: {
                    "amount_due_minor"?: number,"amount_paid_minor"?: number,"amount_refunded_minor"?: number,"brand_deal_id"?: string | null,"business_id"?: string | null,"city_id"?: string | null,"created_at"?: string,"currency"?: string,"hosted_invoice_url"?: string | null,"id"?: string,"issued_at"?: string | null,"kind"?: string,"number"?: string | null,"paid_at"?: string | null,"pdf_url"?: string | null,"period_end"?: string | null,"period_start"?: string | null,"refunded_at"?: string | null,"status"?: string,"stripe_invoice_id"?: string,"subscription_id"?: string | null,"tax_minor"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "invoices_brand_deal_id_fkey"
      columns: ["brand_deal_id"]
isOneToOne: false
      referencedRelation: "brand_deals"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invoices_subscription_id_fkey"
      columns: ["subscription_id"]
isOneToOne: false
      referencedRelation: "subscriptions"
      referencedColumns: ["id"]
    }
                  ]
                },"launch_schedule": {
                  Row: {
                    "city_id": string,"created_at": string,"created_by": string | null,"id": string,"note": string | null,"offer_id": string,"release_at": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "city_id": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"note"?: string | null,"offer_id": string,"release_at": string,"status"?: string
                  }
                  Update: {
                    "city_id"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"note"?: string | null,"offer_id"?: string,"release_at"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "launch_schedule_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "launch_schedule_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "launch_schedule_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "launch_schedule_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "launch_schedule_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"lead_suggestions": {
                  Row: {
                    "created_at": string,"id": string,"lead_id": string,"reason": string | null,"source": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"lead_id": string,"reason"?: string | null,"source": string,"user_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"lead_id"?: string,"reason"?: string | null,"source"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "lead_suggestions_lead_id_fkey"
      columns: ["lead_id"]
isOneToOne: false
      referencedRelation: "leads"
      referencedColumns: ["id"]
    }
                  ]
                },"leads": {
                  Row: {
                    "business_id": string | null,"business_name": string,"city_id": string | null,"created_at": string,"google_place_id": string | null,"id": string,"notes": string | null,"owner_admin_id": string | null,"partner_id": string | null,"reason": string | null,"source": string,"stage": Database["public"]['Enums']["lead_stage"],"suggested_by": string | null,"suggestion_count": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id"?: string | null,"business_name": string,"city_id"?: string | null,"created_at"?: string,"google_place_id"?: string | null,"id"?: string,"notes"?: string | null,"owner_admin_id"?: string | null,"partner_id"?: string | null,"reason"?: string | null,"source": string,"stage"?: Database["public"]['Enums']["lead_stage"],"suggested_by"?: string | null,"suggestion_count"?: number,"updated_at"?: string
                  }
                  Update: {
                    "business_id"?: string | null,"business_name"?: string,"city_id"?: string | null,"created_at"?: string,"google_place_id"?: string | null,"id"?: string,"notes"?: string | null,"owner_admin_id"?: string | null,"partner_id"?: string | null,"reason"?: string | null,"source"?: string,"stage"?: Database["public"]['Enums']["lead_stage"],"suggested_by"?: string | null,"suggestion_count"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "leads_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "leads_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "leads_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "leads_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "leads_partner_id_fkey"
      columns: ["partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["id"]
    }
                  ]
                },"notification_preferences": {
                  Row: {
                    "channel": Database["public"]['Enums']["notification_channel"],"enabled": boolean,"type_key": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel": Database["public"]['Enums']["notification_channel"],"enabled": boolean,"type_key": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "channel"?: Database["public"]['Enums']["notification_channel"],"enabled"?: boolean,"type_key"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_preferences_type_key_fkey"
      columns: ["type_key"]
isOneToOne: false
      referencedRelation: "notification_types"
      referencedColumns: ["key"]
    }
                  ]
                },"notification_types": {
                  Row: {
                    "category": string,"channels_allowed": (Database["public"]['Enums']["notification_channel"])[],"counts_toward_limits": boolean,"default_on": boolean,"description": string,"enabled": boolean,"flag_key": string | null,"key": string,"legal_basis": string,"priority": number,"template_key": string | null,"updated_at": string,"user_controllable": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"channels_allowed"?: (Database["public"]['Enums']["notification_channel"])[],"counts_toward_limits"?: boolean,"default_on"?: boolean,"description": string,"enabled"?: boolean,"flag_key"?: string | null,"key": string,"legal_basis": string,"priority": number,"template_key"?: string | null,"updated_at"?: string,"user_controllable"?: boolean
                  }
                  Update: {
                    "category"?: string,"channels_allowed"?: (Database["public"]['Enums']["notification_channel"])[],"counts_toward_limits"?: boolean,"default_on"?: boolean,"description"?: string,"enabled"?: boolean,"flag_key"?: string | null,"key"?: string,"legal_basis"?: string,"priority"?: number,"template_key"?: string | null,"updated_at"?: string,"user_controllable"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"notifications": {
                  Row: {
                    "body": string,"business_id": string | null,"created_at": string,"data": NonNullable<Json>,"deep_link": string | null,"expires_at": string | null,"id": string,"read_at": string | null,"recipient_id": string,"title": string,"type_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"business_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"deep_link"?: string | null,"expires_at"?: string | null,"id"?: string,"read_at"?: string | null,"recipient_id": string,"title": string,"type_key": string
                  }
                  Update: {
                    "body"?: string,"business_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"deep_link"?: string | null,"expires_at"?: string | null,"id"?: string,"read_at"?: string | null,"recipient_id"?: string,"title"?: string,"type_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_type_key_fkey"
      columns: ["type_key"]
isOneToOne: false
      referencedRelation: "notification_types"
      referencedColumns: ["key"]
    }
                  ]
                },"offer_branches": {
                  Row: {
                    "branch_id": string,"daily_limit": number | null,"offer_id": string,"quantity": number | null,"redeemed_count": number,"sold_out_at": string | null,"total_limit": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"daily_limit"?: number | null,"offer_id": string,"quantity"?: number | null,"redeemed_count"?: number,"sold_out_at"?: string | null,"total_limit"?: number | null
                  }
                  Update: {
                    "branch_id"?: string,"daily_limit"?: number | null,"offer_id"?: string,"quantity"?: number | null,"redeemed_count"?: number,"sold_out_at"?: string | null,"total_limit"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "offer_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offer_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offer_branches_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "offer_branches_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offer_branches_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"offer_daily_counters": {
                  Row: {
                    "branch_id": string,"count": number,"local_date": string,"offer_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"count"?: number,"local_date": string,"offer_id": string
                  }
                  Update: {
                    "branch_id"?: string,"count"?: number,"local_date"?: string,"offer_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "offer_daily_counters_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "offer_daily_counters_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offer_daily_counters_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"offer_views_daily": {
                  Row: {
                    "day": string,"offer_id": string,"views": number
                  }
                  ComputedFields: never
                  Insert: {
                    "day": string,"offer_id": string,"views"?: number
                  }
                  Update: {
                    "day"?: string,"offer_id"?: string,"views"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "offer_views_daily_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "offer_views_daily_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offer_views_daily_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"offers": {
                  Row: {
                    "age_18_plus": boolean,"allow_swipe": boolean,"approved_at": string | null,"approved_by": string | null,"audience": Database["public"]['Enums']["audience"],"business_id": string,"category_id": string | null,"change_request_note": string | null,"check_method": Database["public"]['Enums']["check_method"],"client_ref": string | null,"cooldown_minutes": number,"created_at": string,"created_by": string | null,"daily_limit": number | null,"deleted_at": string | null,"description": string,"edited_by_stuco": boolean,"editors_pick": boolean,"ends_at": string | null,"featured_weight": number,"frequency": Database["public"]['Enums']["use_frequency"],"id": string,"image_url": string | null,"is_online": boolean | null,"last_edited_by": string | null,"paused_by": string | null,"pending_changes": Json | null,"pending_submitted_at": string | null,"quantity_mode": Database["public"]['Enums']["quantity_mode"],"redeemed_count": number,"redemption_mode": Database["public"]['Enums']["redemption_mode"],"rejection_reason": string | null,"reveal_only_at_branch": boolean,"search_tsv": unknown,"starts_at": string,"status": Database["public"]['Enums']["content_status"],"submitted_at": string | null,"template_key": string | null,"terms": string,"till_code": string | null,"title": string,"total_limit": number | null,"total_quantity": number | null,"updated_at": string,"url": string | null,"valid_slots": NonNullable<Json>,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "age_18_plus"?: boolean,"allow_swipe"?: boolean,"approved_at"?: string | null,"approved_by"?: string | null,"audience"?: Database["public"]['Enums']["audience"],"business_id": string,"category_id"?: string | null,"change_request_note"?: string | null,"check_method"?: Database["public"]['Enums']["check_method"],"client_ref"?: string | null,"cooldown_minutes"?: number,"created_at"?: string,"created_by"?: string | null,"daily_limit"?: number | null,"deleted_at"?: string | null,"description": string,"edited_by_stuco"?: boolean,"editors_pick"?: boolean,"ends_at"?: string | null,"featured_weight"?: number,"frequency"?: Database["public"]['Enums']["use_frequency"],"id"?: string,"image_url"?: string | null,"is_online"?: never,"last_edited_by"?: string | null,"paused_by"?: string | null,"pending_changes"?: Json | null,"pending_submitted_at"?: string | null,"quantity_mode"?: Database["public"]['Enums']["quantity_mode"],"redeemed_count"?: number,"redemption_mode"?: Database["public"]['Enums']["redemption_mode"],"rejection_reason"?: string | null,"reveal_only_at_branch"?: boolean,"search_tsv"?: never,"starts_at"?: string,"status"?: Database["public"]['Enums']["content_status"],"submitted_at"?: string | null,"template_key"?: string | null,"terms": string,"till_code"?: string | null,"title": string,"total_limit"?: number | null,"total_quantity"?: number | null,"updated_at"?: string,"url"?: string | null,"valid_slots"?: NonNullable<Json>,"version"?: number
                  }
                  Update: {
                    "age_18_plus"?: boolean,"allow_swipe"?: boolean,"approved_at"?: string | null,"approved_by"?: string | null,"audience"?: Database["public"]['Enums']["audience"],"business_id"?: string,"category_id"?: string | null,"change_request_note"?: string | null,"check_method"?: Database["public"]['Enums']["check_method"],"client_ref"?: string | null,"cooldown_minutes"?: number,"created_at"?: string,"created_by"?: string | null,"daily_limit"?: number | null,"deleted_at"?: string | null,"description"?: string,"edited_by_stuco"?: boolean,"editors_pick"?: boolean,"ends_at"?: string | null,"featured_weight"?: number,"frequency"?: Database["public"]['Enums']["use_frequency"],"id"?: string,"image_url"?: string | null,"is_online"?: never,"last_edited_by"?: string | null,"paused_by"?: string | null,"pending_changes"?: Json | null,"pending_submitted_at"?: string | null,"quantity_mode"?: Database["public"]['Enums']["quantity_mode"],"redeemed_count"?: number,"redemption_mode"?: Database["public"]['Enums']["redemption_mode"],"rejection_reason"?: string | null,"reveal_only_at_branch"?: boolean,"search_tsv"?: never,"starts_at"?: string,"status"?: Database["public"]['Enums']["content_status"],"submitted_at"?: string | null,"template_key"?: string | null,"terms"?: string,"till_code"?: string | null,"title"?: string,"total_limit"?: number | null,"total_quantity"?: number | null,"updated_at"?: string,"url"?: string | null,"valid_slots"?: NonNullable<Json>,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "offers_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offers_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offers_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    }
                  ]
                },"partner_campaigns": {
                  Row: {
                    "city_id": string | null,"created_at": string,"created_by": string | null,"ends_at": string,"id": string,"name": string,"rate_minor": number,"starts_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "city_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"ends_at": string,"id"?: string,"name": string,"rate_minor": number,"starts_at": string
                  }
                  Update: {
                    "city_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"ends_at"?: string,"id"?: string,"name"?: string,"rate_minor"?: number,"starts_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_campaigns_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_campaigns_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    }
                  ]
                },"partner_earnings": {
                  Row: {
                    "amount_minor": number,"campaign_id": string | null,"city_id": string | null,"converted_at": string | null,"created_at": string,"currency": string,"decided_at": string | null,"held_reason": string | null,"hold_until": string,"id": string,"kind": string,"partner_id": string,"payout_id": string | null,"referral_id": string | null,"released_at": string | null,"status": Database["public"]['Enums']["earning_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"campaign_id"?: string | null,"city_id"?: string | null,"converted_at"?: string | null,"created_at"?: string,"currency"?: string,"decided_at"?: string | null,"held_reason"?: string | null,"hold_until"?: string,"id"?: string,"kind": string,"partner_id": string,"payout_id"?: string | null,"referral_id"?: string | null,"released_at"?: string | null,"status"?: Database["public"]['Enums']["earning_status"]
                  }
                  Update: {
                    "amount_minor"?: number,"campaign_id"?: string | null,"city_id"?: string | null,"converted_at"?: string | null,"created_at"?: string,"currency"?: string,"decided_at"?: string | null,"held_reason"?: string | null,"hold_until"?: string,"id"?: string,"kind"?: string,"partner_id"?: string,"payout_id"?: string | null,"referral_id"?: string | null,"released_at"?: string | null,"status"?: Database["public"]['Enums']["earning_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_earnings_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "partner_campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_earnings_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_earnings_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_earnings_partner_id_fkey"
      columns: ["partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_earnings_payout_id_fkey"
      columns: ["payout_id"]
isOneToOne: false
      referencedRelation: "partner_payouts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partner_earnings_referral_id_fkey"
      columns: ["referral_id"]
isOneToOne: false
      referencedRelation: "referrals"
      referencedColumns: ["id"]
    }
                  ]
                },"partner_payouts": {
                  Row: {
                    "amount_minor": number,"created_at": string,"currency": string,"id": string,"paid_at": string | null,"paid_by": string | null,"partner_id": string,"period": string,"reference": string | null,"status": Database["public"]['Enums']["payout_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"created_at"?: string,"currency"?: string,"id"?: string,"paid_at"?: string | null,"paid_by"?: string | null,"partner_id": string,"period": string,"reference"?: string | null,"status"?: Database["public"]['Enums']["payout_status"]
                  }
                  Update: {
                    "amount_minor"?: number,"created_at"?: string,"currency"?: string,"id"?: string,"paid_at"?: string | null,"paid_by"?: string | null,"partner_id"?: string,"period"?: string,"reference"?: string | null,"status"?: Database["public"]['Enums']["payout_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_payouts_partner_id_fkey"
      columns: ["partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["id"]
    }
                  ]
                },"partner_users": {
                  Row: {
                    "analytics_id": string,"analytics_opt_in": boolean,"analytics_opt_in_at": string | null,"created_at": string,"partner_id": string,"role": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analytics_id"?: string,"analytics_opt_in"?: boolean,"analytics_opt_in_at"?: string | null,"created_at"?: string,"partner_id": string,"role"?: string,"user_id": string
                  }
                  Update: {
                    "analytics_id"?: string,"analytics_opt_in"?: boolean,"analytics_opt_in_at"?: string | null,"created_at"?: string,"partner_id"?: string,"role"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "partner_users_partner_id_fkey"
      columns: ["partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["id"]
    }
                  ]
                },"partners": {
                  Row: {
                    "age_18_confirmed": boolean,"approved_at": string | null,"approved_by": string | null,"city_id": string | null,"code": string,"contact_email": string,"created_at": string,"expected_reach": string | null,"id": string,"name": string,"payout_method": string | null,"priority_noncash_reward": boolean,"rate_override_minor": number | null,"social_links": NonNullable<Json>,"status": Database["public"]['Enums']["partner_status"],"suspended_at": string | null,"terms_version": string | null,"type": Database["public"]['Enums']["partner_type"],"university_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "age_18_confirmed": boolean,"approved_at"?: string | null,"approved_by"?: string | null,"city_id"?: string | null,"code": string,"contact_email": string,"created_at"?: string,"expected_reach"?: string | null,"id"?: string,"name": string,"payout_method"?: string | null,"priority_noncash_reward"?: boolean,"rate_override_minor"?: number | null,"social_links"?: NonNullable<Json>,"status"?: Database["public"]['Enums']["partner_status"],"suspended_at"?: string | null,"terms_version"?: string | null,"type": Database["public"]['Enums']["partner_type"],"university_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "age_18_confirmed"?: boolean,"approved_at"?: string | null,"approved_by"?: string | null,"city_id"?: string | null,"code"?: string,"contact_email"?: string,"created_at"?: string,"expected_reach"?: string | null,"id"?: string,"name"?: string,"payout_method"?: string | null,"priority_noncash_reward"?: boolean,"rate_override_minor"?: number | null,"social_links"?: NonNullable<Json>,"status"?: Database["public"]['Enums']["partner_status"],"suspended_at"?: string | null,"terms_version"?: string | null,"type"?: Database["public"]['Enums']["partner_type"],"university_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "partners_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partners_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "partners_university_id_fkey"
      columns: ["university_id"]
isOneToOne: false
      referencedRelation: "universities"
      referencedColumns: ["id"]
    }
                  ]
                },"privacy_complaints": {
                  Row: {
                    "ack_due_at": string,"acknowledged_at": string | null,"body": string,"created_at": string,"email": string | null,"handled_by": string | null,"id": string,"outcome": string | null,"resolved_at": string | null,"status": string,"subject": string,"submitted_at": string,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "ack_due_at"?: string,"acknowledged_at"?: string | null,"body": string,"created_at"?: string,"email"?: string | null,"handled_by"?: string | null,"id"?: string,"outcome"?: string | null,"resolved_at"?: string | null,"status"?: string,"subject": string,"submitted_at"?: string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "ack_due_at"?: string,"acknowledged_at"?: string | null,"body"?: string,"created_at"?: string,"email"?: string | null,"handled_by"?: string | null,"id"?: string,"outcome"?: string | null,"resolved_at"?: string | null,"status"?: string,"subject"?: string,"submitted_at"?: string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "analytics_id": string,"analytics_opt_in": boolean,"analytics_opt_in_at": string | null,"created_at": string,"date_of_birth": string,"deletion_requested_at": string | null,"first_name": string,"home_city_id": string | null,"hometown_city": string | null,"hometown_country": string | null,"id": string,"inactive_warned_at": string | null,"interests": (string)[],"last_active_at": string | null,"last_name": string,"login_email": string,"marketing_opt_in": boolean,"marketing_opt_in_at": string | null,"member_code": string | null,"partner_id": string | null,"personal_email": string | null,"quiet_from": string,"quiet_to": string,"referral_recorded_at": string | null,"show_student_offers": boolean,"status": Database["public"]['Enums']["account_status"],"status_before_deletion": Database["public"]['Enums']["account_status"] | null,"student_intent": boolean,"terms_version": string,"tier": Database["public"]['Enums']["user_tier"],"university_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analytics_id"?: string,"analytics_opt_in"?: boolean,"analytics_opt_in_at"?: string | null,"created_at"?: string,"date_of_birth": string,"deletion_requested_at"?: string | null,"first_name": string,"home_city_id"?: string | null,"hometown_city"?: string | null,"hometown_country"?: string | null,"id": string,"inactive_warned_at"?: string | null,"interests"?: (string)[],"last_active_at"?: string | null,"last_name": string,"login_email": string,"marketing_opt_in"?: boolean,"marketing_opt_in_at"?: string | null,"member_code"?: string | null,"partner_id"?: string | null,"personal_email"?: string | null,"quiet_from"?: string,"quiet_to"?: string,"referral_recorded_at"?: string | null,"show_student_offers": boolean,"status"?: Database["public"]['Enums']["account_status"],"status_before_deletion"?: Database["public"]['Enums']["account_status"] | null,"student_intent": boolean,"terms_version": string,"tier"?: Database["public"]['Enums']["user_tier"],"university_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "analytics_id"?: string,"analytics_opt_in"?: boolean,"analytics_opt_in_at"?: string | null,"created_at"?: string,"date_of_birth"?: string,"deletion_requested_at"?: string | null,"first_name"?: string,"home_city_id"?: string | null,"hometown_city"?: string | null,"hometown_country"?: string | null,"id"?: string,"inactive_warned_at"?: string | null,"interests"?: (string)[],"last_active_at"?: string | null,"last_name"?: string,"login_email"?: string,"marketing_opt_in"?: boolean,"marketing_opt_in_at"?: string | null,"member_code"?: string | null,"partner_id"?: string | null,"personal_email"?: string | null,"quiet_from"?: string,"quiet_to"?: string,"referral_recorded_at"?: string | null,"show_student_offers"?: boolean,"status"?: Database["public"]['Enums']["account_status"],"status_before_deletion"?: Database["public"]['Enums']["account_status"] | null,"student_intent"?: boolean,"terms_version"?: string,"tier"?: Database["public"]['Enums']["user_tier"],"university_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_home_city_id_fkey"
      columns: ["home_city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "profiles_home_city_id_fkey"
      columns: ["home_city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "profiles_partner_fk"
      columns: ["partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "profiles_university_id_fkey"
      columns: ["university_id"]
isOneToOne: false
      referencedRelation: "universities"
      referencedColumns: ["id"]
    }
                  ]
                },"punch_card_template_branches": {
                  Row: {
                    "branch_id": string,"template_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"template_id": string
                  }
                  Update: {
                    "branch_id"?: string,"template_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "punch_card_template_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_card_template_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_card_template_branches_template_id_fkey"
      columns: ["template_id"]
isOneToOne: false
      referencedRelation: "punch_card_templates"
      referencedColumns: ["id"]
    }
                  ]
                },"punch_card_templates": {
                  Row: {
                    "all_branches": boolean,"audience": Database["public"]['Enums']["audience"],"business_id": string,"created_at": string,"created_by": string | null,"deleted_at": string | null,"edited_by_stuco": boolean,"id": string,"last_edited_by": string | null,"paused_by": string | null,"reward_text": string,"stamp_daily_limit": number | null,"stamp_expiry_days": number | null,"stamp_gap_minutes": number | null,"stamps_per_scan_max": number | null,"stamps_required": number,"status": Database["public"]['Enums']["content_status"],"title": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "all_branches"?: boolean,"audience"?: Database["public"]['Enums']["audience"],"business_id": string,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"edited_by_stuco"?: boolean,"id"?: string,"last_edited_by"?: string | null,"paused_by"?: string | null,"reward_text": string,"stamp_daily_limit"?: number | null,"stamp_expiry_days"?: number | null,"stamp_gap_minutes"?: number | null,"stamps_per_scan_max"?: number | null,"stamps_required": number,"status"?: Database["public"]['Enums']["content_status"],"title": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "all_branches"?: boolean,"audience"?: Database["public"]['Enums']["audience"],"business_id"?: string,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"edited_by_stuco"?: boolean,"id"?: string,"last_edited_by"?: string | null,"paused_by"?: string | null,"reward_text"?: string,"stamp_daily_limit"?: number | null,"stamp_expiry_days"?: number | null,"stamp_gap_minutes"?: number | null,"stamps_per_scan_max"?: number | null,"stamps_required"?: number,"status"?: Database["public"]['Enums']["content_status"],"title"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "punch_card_templates_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_card_templates_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"punch_cards": {
                  Row: {
                    "business_id": string,"completed_at": string | null,"created_at": string,"frozen_at": string | null,"id": string,"last_stamp_at": string | null,"reward_grace_until": string | null,"reward_ready_at": string | null,"reward_redeemed_branch_id": string | null,"reward_redeemed_device_id": string | null,"stamps_count": number,"started_at": string,"status": Database["public"]['Enums']["punch_card_status"],"status_before_freeze": Database["public"]['Enums']["punch_card_status"] | null,"template_id": string,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"completed_at"?: string | null,"created_at"?: string,"frozen_at"?: string | null,"id"?: string,"last_stamp_at"?: string | null,"reward_grace_until"?: string | null,"reward_ready_at"?: string | null,"reward_redeemed_branch_id"?: string | null,"reward_redeemed_device_id"?: string | null,"stamps_count"?: number,"started_at"?: string,"status"?: Database["public"]['Enums']["punch_card_status"],"status_before_freeze"?: Database["public"]['Enums']["punch_card_status"] | null,"template_id": string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "business_id"?: string,"completed_at"?: string | null,"created_at"?: string,"frozen_at"?: string | null,"id"?: string,"last_stamp_at"?: string | null,"reward_grace_until"?: string | null,"reward_ready_at"?: string | null,"reward_redeemed_branch_id"?: string | null,"reward_redeemed_device_id"?: string | null,"stamps_count"?: number,"started_at"?: string,"status"?: Database["public"]['Enums']["punch_card_status"],"status_before_freeze"?: Database["public"]['Enums']["punch_card_status"] | null,"template_id"?: string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "punch_cards_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_cards_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_cards_reward_redeemed_branch_id_fkey"
      columns: ["reward_redeemed_branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_cards_reward_redeemed_branch_id_fkey"
      columns: ["reward_redeemed_branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_cards_reward_redeemed_device_id_fkey"
      columns: ["reward_redeemed_device_id"]
isOneToOne: false
      referencedRelation: "staff_devices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_cards_template_id_fkey"
      columns: ["template_id"]
isOneToOne: false
      referencedRelation: "punch_card_templates"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "punch_cards_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"push_tokens": {
                  Row: {
                    "created_at": string,"device_id": string | null,"id": string,"last_seen_at": string,"platform": string,"token": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"device_id"?: string | null,"id"?: string,"last_seen_at"?: string,"platform": string,"token": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"device_id"?: string | null,"id"?: string,"last_seen_at"?: string,"platform"?: string,"token"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "push_tokens_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "student_devices"
      referencedColumns: ["id"]
    }
                  ]
                },"quick_create_templates": {
                  Row: {
                    "active": boolean,"category_id": string | null,"defaults": NonNullable<Json>,"fields": NonNullable<Json>,"id": string,"key": string,"name": string,"sort_order": number,"terms_pattern": string,"title_pattern": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"category_id"?: string | null,"defaults"?: NonNullable<Json>,"fields"?: NonNullable<Json>,"id"?: string,"key": string,"name": string,"sort_order"?: number,"terms_pattern": string,"title_pattern": string
                  }
                  Update: {
                    "active"?: boolean,"category_id"?: string | null,"defaults"?: NonNullable<Json>,"fields"?: NonNullable<Json>,"id"?: string,"key"?: string,"name"?: string,"sort_order"?: number,"terms_pattern"?: string,"title_pattern"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "quick_create_templates_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    }
                  ]
                },"redemptions": {
                  Row: {
                    "accuracy_m": number | null,"anonymised_at": string | null,"branch_id": string | null,"business_id": string,"created_at": string,"device_id": string | null,"distance_m": number | null,"first_ever": boolean,"first_visit": boolean,"geo_result": string,"id": string,"idempotency_key": string | null,"local_date": string,"method": Database["public"]['Enums']["redemption_method"],"offer_id": string,"one_time_code": string | null,"reverse_reason": string | null,"reversed_at": string | null,"reversed_by": string | null,"scanned_by": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "accuracy_m"?: number | null,"anonymised_at"?: string | null,"branch_id"?: string | null,"business_id": string,"created_at"?: string,"device_id"?: string | null,"distance_m"?: number | null,"first_ever"?: boolean,"first_visit"?: boolean,"geo_result"?: string,"id"?: string,"idempotency_key"?: string | null,"local_date": string,"method": Database["public"]['Enums']["redemption_method"],"offer_id": string,"one_time_code"?: string | null,"reverse_reason"?: string | null,"reversed_at"?: string | null,"reversed_by"?: string | null,"scanned_by"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "accuracy_m"?: number | null,"anonymised_at"?: string | null,"branch_id"?: string | null,"business_id"?: string,"created_at"?: string,"device_id"?: string | null,"distance_m"?: number | null,"first_ever"?: boolean,"first_visit"?: boolean,"geo_result"?: string,"id"?: string,"idempotency_key"?: string | null,"local_date"?: string,"method"?: Database["public"]['Enums']["redemption_method"],"offer_id"?: string,"one_time_code"?: string | null,"reverse_reason"?: string | null,"reversed_at"?: string | null,"reversed_by"?: string | null,"scanned_by"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "redemptions_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "redemptions_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "redemptions_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "redemptions_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "redemptions_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "staff_devices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "redemptions_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "redemptions_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "redemptions_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "redemptions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"referrals": {
                  Row: {
                    "city_id": string | null,"created_at": string,"decoupled_at": string | null,"first_redemption_at": string | null,"fraud_flag": boolean,"fraud_reason": string | null,"id": string,"partner_id": string,"signed_up_at": string,"user_id": string | null,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "city_id"?: string | null,"created_at"?: string,"decoupled_at"?: string | null,"first_redemption_at"?: string | null,"fraud_flag"?: boolean,"fraud_reason"?: string | null,"id"?: string,"partner_id": string,"signed_up_at"?: string,"user_id"?: string | null,"verified_at"?: string | null
                  }
                  Update: {
                    "city_id"?: string | null,"created_at"?: string,"decoupled_at"?: string | null,"first_redemption_at"?: string | null,"fraud_flag"?: boolean,"fraud_reason"?: string | null,"id"?: string,"partner_id"?: string,"signed_up_at"?: string,"user_id"?: string | null,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "referrals_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "referrals_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "referrals_partner_id_fkey"
      columns: ["partner_id"]
isOneToOne: false
      referencedRelation: "partners"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "referrals_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"reports": {
                  Row: {
                    "branch_id": string | null,"business_id": string,"case_id": string,"comment": string | null,"context": NonNullable<Json>,"created_at": string,"id": string,"offer_id": string | null,"photo_path": string | null,"reason": Database["public"]['Enums']["case_reason"],"redemption_id": string | null,"reporter_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id"?: string | null,"business_id": string,"case_id": string,"comment"?: string | null,"context"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"offer_id"?: string | null,"photo_path"?: string | null,"reason": Database["public"]['Enums']["case_reason"],"redemption_id"?: string | null,"reporter_id"?: string | null
                  }
                  Update: {
                    "branch_id"?: string | null,"business_id"?: string,"case_id"?: string,"comment"?: string | null,"context"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"offer_id"?: string | null,"photo_path"?: string | null,"reason"?: Database["public"]['Enums']["case_reason"],"redemption_id"?: string | null,"reporter_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "reports_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "reports_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_redemption_id_fkey"
      columns: ["redemption_id"]
isOneToOne: false
      referencedRelation: "redemptions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_reporter_id_fkey"
      columns: ["reporter_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"reserved_slugs": {
                  Row: {
                    "slug": string
                  }
                  ComputedFields: never
                  Insert: {
                    "slug": string
                  }
                  Update: {
                    "slug"?: string
                  }
                  Relationships: [
                    
                  ]
                },"settings": {
                  Row: {
                    "client_visible": boolean,"decision_ref": string | null,"description": string,"key": string,"updated_at": string,"updated_by": string | null,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "client_visible"?: boolean,"decision_ref"?: string | null,"description": string,"key": string,"updated_at"?: string,"updated_by"?: string | null,"value": NonNullable<Json>
                  }
                  Update: {
                    "client_visible"?: boolean,"decision_ref"?: string | null,"description"?: string,"key"?: string,"updated_at"?: string,"updated_by"?: string | null,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    
                  ]
                },"staff_devices": {
                  Row: {
                    "auth_user_id": string | null,"branch_id": string,"business_id": string,"id": string,"last_seen_at": string | null,"linked_at": string,"linked_by": string | null,"name": string,"revoked_at": string | null,"revoked_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_user_id"?: string | null,"branch_id": string,"business_id": string,"id"?: string,"last_seen_at"?: string | null,"linked_at"?: string,"linked_by"?: string | null,"name"?: string,"revoked_at"?: string | null,"revoked_by"?: string | null
                  }
                  Update: {
                    "auth_user_id"?: string | null,"branch_id"?: string,"business_id"?: string,"id"?: string,"last_seen_at"?: string | null,"linked_at"?: string,"linked_by"?: string | null,"name"?: string,"revoked_at"?: string | null,"revoked_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_devices_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_devices_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_devices_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_devices_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"stamps": {
                  Row: {
                    "action_id": string,"added_by": string | null,"branch_id": string | null,"business_id": string,"card_id": string,"created_at": string,"delta": number,"device_id": string | null,"expires_at": string | null,"id": string,"kind": string,"reason": string | null,"reversed_at": string | null,"reversed_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action_id": string,"added_by"?: string | null,"branch_id"?: string | null,"business_id": string,"card_id": string,"created_at"?: string,"delta": number,"device_id"?: string | null,"expires_at"?: string | null,"id"?: string,"kind": string,"reason"?: string | null,"reversed_at"?: string | null,"reversed_by"?: string | null
                  }
                  Update: {
                    "action_id"?: string,"added_by"?: string | null,"branch_id"?: string | null,"business_id"?: string,"card_id"?: string,"created_at"?: string,"delta"?: number,"device_id"?: string | null,"expires_at"?: string | null,"id"?: string,"kind"?: string,"reason"?: string | null,"reversed_at"?: string | null,"reversed_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "stamps_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stamps_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stamps_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stamps_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stamps_card_id_fkey"
      columns: ["card_id"]
isOneToOne: false
      referencedRelation: "punch_cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stamps_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "staff_devices"
      referencedColumns: ["id"]
    }
                  ]
                },"strikes": {
                  Row: {
                    "business_id": string,"case_id": string | null,"expires_at": string,"id": string,"issued_at": string,"issued_by": string | null,"offer_id": string | null,"reason": string,"revoked_at": string | null,"revoked_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"case_id"?: string | null,"expires_at"?: string,"id"?: string,"issued_at"?: string,"issued_by"?: string | null,"offer_id"?: string | null,"reason": string,"revoked_at"?: string | null,"revoked_by"?: string | null
                  }
                  Update: {
                    "business_id"?: string,"case_id"?: string | null,"expires_at"?: string,"id"?: string,"issued_at"?: string,"issued_by"?: string | null,"offer_id"?: string | null,"reason"?: string,"revoked_at"?: string | null,"revoked_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "strikes_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "strikes_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "strikes_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "strikes_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "strikes_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "strikes_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"student_devices": {
                  Row: {
                    "app_version": string | null,"created_at": string,"id": string,"installation_id": string,"label": string | null,"last_seen_at": string,"platform": string,"revoked_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "app_version"?: string | null,"created_at"?: string,"id"?: string,"installation_id": string,"label"?: string | null,"last_seen_at"?: string,"platform": string,"revoked_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "app_version"?: string | null,"created_at"?: string,"id"?: string,"installation_id"?: string,"label"?: string | null,"last_seen_at"?: string,"platform"?: string,"revoked_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "student_devices_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"subscriptions": {
                  Row: {
                    "business_id": string,"cancel_at_period_end": boolean,"created_at": string,"currency": string,"current_period_end": string | null,"current_period_start": string | null,"discount_pct": number,"extra_locations": number,"guarantee_extended_at": string | null,"id": string,"loyalty": boolean,"plan": Database["public"]['Enums']["plan_code"],"published_launch_at_purchase": string | null,"renewal_reminded_30d_at": string | null,"renewal_reminded_7d_at": string | null,"status": Database["public"]['Enums']["subscription_status"],"stripe_schedule_id": string | null,"stripe_subscription_id": string | null,"updated_at": string,"year1_end_at": string | null,"year1_start_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"cancel_at_period_end"?: boolean,"created_at"?: string,"currency"?: string,"current_period_end"?: string | null,"current_period_start"?: string | null,"discount_pct"?: number,"extra_locations"?: number,"guarantee_extended_at"?: string | null,"id"?: string,"loyalty"?: boolean,"plan": Database["public"]['Enums']["plan_code"],"published_launch_at_purchase"?: string | null,"renewal_reminded_30d_at"?: string | null,"renewal_reminded_7d_at"?: string | null,"status": Database["public"]['Enums']["subscription_status"],"stripe_schedule_id"?: string | null,"stripe_subscription_id"?: string | null,"updated_at"?: string,"year1_end_at"?: string | null,"year1_start_at"?: string | null
                  }
                  Update: {
                    "business_id"?: string,"cancel_at_period_end"?: boolean,"created_at"?: string,"currency"?: string,"current_period_end"?: string | null,"current_period_start"?: string | null,"discount_pct"?: number,"extra_locations"?: number,"guarantee_extended_at"?: string | null,"id"?: string,"loyalty"?: boolean,"plan"?: Database["public"]['Enums']["plan_code"],"published_launch_at_purchase"?: string | null,"renewal_reminded_30d_at"?: string | null,"renewal_reminded_7d_at"?: string | null,"status"?: Database["public"]['Enums']["subscription_status"],"stripe_schedule_id"?: string | null,"stripe_subscription_id"?: string | null,"updated_at"?: string,"year1_end_at"?: string | null,"year1_start_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "subscriptions_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "subscriptions_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"team_member_branches": {
                  Row: {
                    "branch_id": string,"team_member_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"team_member_id": string
                  }
                  Update: {
                    "branch_id"?: string,"team_member_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_member_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_member_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_member_branches_team_member_id_fkey"
      columns: ["team_member_id"]
isOneToOne: false
      referencedRelation: "team_members"
      referencedColumns: ["id"]
    }
                  ]
                },"team_members": {
                  Row: {
                    "accepted_at": string | null,"acting_owner": boolean,"all_branches": boolean,"business_id": string,"can_edit_content": boolean,"can_manage_devices": boolean,"can_promote": boolean,"can_reply_issues": boolean,"can_view_stats": boolean,"created_at": string,"id": string,"invited_by": string | null,"invited_email": string | null,"removed_at": string | null,"role": Database["public"]['Enums']["team_role"],"role_title": string | null,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"acting_owner"?: boolean,"all_branches"?: boolean,"business_id": string,"can_edit_content"?: boolean,"can_manage_devices"?: boolean,"can_promote"?: boolean,"can_reply_issues"?: boolean,"can_view_stats"?: boolean,"created_at"?: string,"id"?: string,"invited_by"?: string | null,"invited_email"?: string | null,"removed_at"?: string | null,"role": Database["public"]['Enums']["team_role"],"role_title"?: string | null,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "accepted_at"?: string | null,"acting_owner"?: boolean,"all_branches"?: boolean,"business_id"?: string,"can_edit_content"?: boolean,"can_manage_devices"?: boolean,"can_promote"?: boolean,"can_reply_issues"?: boolean,"can_view_stats"?: boolean,"created_at"?: string,"id"?: string,"invited_by"?: string | null,"invited_email"?: string | null,"removed_at"?: string | null,"role"?: Database["public"]['Enums']["team_role"],"role_title"?: string | null,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_members_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_members_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "business_users"
      referencedColumns: ["user_id"]
    }
                  ]
                },"universities": {
                  Row: {
                    "city_id": string | null,"country_code": string,"created_at": string,"id": string,"name": string,"short_name": string | null,"status": Database["public"]['Enums']["campus_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "city_id"?: string | null,"country_code"?: string,"created_at"?: string,"id"?: string,"name": string,"short_name"?: string | null,"status"?: Database["public"]['Enums']["campus_status"],"updated_at"?: string
                  }
                  Update: {
                    "city_id"?: string | null,"country_code"?: string,"created_at"?: string,"id"?: string,"name"?: string,"short_name"?: string | null,"status"?: Database["public"]['Enums']["campus_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "universities_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "universities_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    }
                  ]
                },"university_domains": {
                  Row: {
                    "created_at": string,"domain": string,"is_student": boolean,"university_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"domain": string,"is_student"?: boolean,"university_id": string
                  }
                  Update: {
                    "created_at"?: string,"domain"?: string,"is_student"?: boolean,"university_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "university_domains_university_id_fkey"
      columns: ["university_id"]
isOneToOne: false
      referencedRelation: "universities"
      referencedColumns: ["id"]
    }
                  ]
                },"verifications": {
                  Row: {
                    "created_at": string,"expires_at": string | null,"id": string,"id_image_path": string | null,"method": Database["public"]['Enums']["verification_method"],"rejection_reason": string | null,"reviewed_by": string | null,"status": Database["public"]['Enums']["verification_status"],"uni_email": string | null,"university_id": string | null,"updated_at": string,"user_id": string,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at"?: string | null,"id"?: string,"id_image_path"?: string | null,"method": Database["public"]['Enums']["verification_method"],"rejection_reason"?: string | null,"reviewed_by"?: string | null,"status"?: Database["public"]['Enums']["verification_status"],"uni_email"?: string | null,"university_id"?: string | null,"updated_at"?: string,"user_id": string,"verified_at"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string | null,"id"?: string,"id_image_path"?: string | null,"method"?: Database["public"]['Enums']["verification_method"],"rejection_reason"?: string | null,"reviewed_by"?: string | null,"status"?: Database["public"]['Enums']["verification_status"],"uni_email"?: string | null,"university_id"?: string | null,"updated_at"?: string,"user_id"?: string,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "verifications_university_id_fkey"
      columns: ["university_id"]
isOneToOne: false
      referencedRelation: "universities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "verifications_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"waitlist": {
                  Row: {
                    "city_id": string | null,"city_name": string,"created_at": string,"email": string | null,"general_updates_opt_in_at": string | null,"general_updates_withdrawn_at": string | null,"id": string,"notified_at": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "city_id"?: string | null,"city_name": string,"created_at"?: string,"email"?: string | null,"general_updates_opt_in_at"?: string | null,"general_updates_withdrawn_at"?: string | null,"id"?: string,"notified_at"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "city_id"?: string | null,"city_name"?: string,"created_at"?: string,"email"?: string | null,"general_updates_opt_in_at"?: string | null,"general_updates_withdrawn_at"?: string | null,"id"?: string,"notified_at"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "waitlist_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "waitlist_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "waitlist_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "mv_offer_popularity_7d": {
                  Row: {
                    "city_id": string | null,"offer_id": string,"popularity": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "businesses_home_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "businesses_home_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    }
                  ]
                },"offer_versions": {
                  Row: {
                    "before": Json | null,"change_size": string | null,"changed_by": string | null,"changed_fields": (string)[] | null,"created_at": string,"id": number,"offer_id": string,"reason": string | null,"snapshot": NonNullable<Json>,"source": Database["public"]['Enums']["change_source"],"version": number
                  }
                  ComputedFields: never
                  Insert: {
                           "before"?: Json | null,"change_size"?: string | null,"changed_by"?: string | null,"changed_fields"?: (string)[] | null,"created_at"?: string | null,"id"?: number | null,"offer_id"?: string | null,"reason"?: string | null,"snapshot"?: Json | null,"source"?: Database["public"]['Enums']["change_source"] | null,"version"?: number | null
                         }
                        Update: {
                           "before"?: Json | null,"change_size"?: string | null,"changed_by"?: string | null,"changed_fields"?: (string)[] | null,"created_at"?: string | null,"id"?: number | null,"offer_id"?: string | null,"reason"?: string | null,"snapshot"?: Json | null,"source"?: Database["public"]['Enums']["change_source"] | null,"version"?: number | null
                         }
                        Relationships: [
                    
                  ]
                },"v_admin_fraud_flags": {
                  Row: {
                    "at": string,"details": Json | null,"entity": string,"entity_id": string | null,"id": number,"kind": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "at"?: string | null,"details"?: never,"entity"?: string | null,"entity_id"?: string | null,"id"?: number | null,"kind"?: never
                         }
                        Update: {
                           "at"?: string | null,"details"?: never,"entity"?: string | null,"entity_id"?: string | null,"id"?: number | null,"kind"?: never
                         }
                        Relationships: [
                    
                  ]
                },"v_public_affiliate_offers": {
                  Row: {
                    "audience": Database["public"]['Enums']["audience"],"brand_name": string,"category_id": string | null,"description": string | null,"ends_at": string | null,"featured_weight": number,"has_code": boolean | null,"id": string,"image_url": string | null,"starts_at": string,"terms": string | null,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                           "audience"?: Database["public"]['Enums']["audience"] | null,"brand_name"?: string | null,"category_id"?: string | null,"description"?: string | null,"ends_at"?: string | null,"featured_weight"?: number | null,"has_code"?: never,"id"?: string | null,"image_url"?: string | null,"starts_at"?: string | null,"terms"?: string | null,"title"?: string | null
                         }
                        Update: {
                           "audience"?: Database["public"]['Enums']["audience"] | null,"brand_name"?: string | null,"category_id"?: string | null,"description"?: string | null,"ends_at"?: string | null,"featured_weight"?: number | null,"has_code"?: never,"id"?: string | null,"image_url"?: string | null,"starts_at"?: string | null,"terms"?: string | null,"title"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "affiliate_offers_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    }
                  ]
                },"v_public_branches": {
                  Row: {
                    "address_line1": string,"address_line2": string | null,"banner_url": string | null,"business_id": string,"business_name": string,"business_slug": string,"city_id": string | null,"country_code": string,"holiday_closures": (string)[],"id": string,"instagram": string | null,"lat": number | null,"lng": number | null,"logo_url": string | null,"name": string,"opening_hours": NonNullable<Json>,"phone": string | null,"postcode": string,"radius_m": number,"short_description": string | null,"slug": string,"timezone": string,"town": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "branches_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "branches_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "branches_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "branches_city_id_fkey"
      columns: ["city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    }
                  ]
                },"v_public_businesses": {
                  Row: {
                    "banner_url": string | null,"branch_count": number | null,"category_id": string | null,"description": string | null,"display_name": string,"home_city_id": string | null,"id": string,"instagram": string | null,"logo_url": string | null,"phone": string | null,"slug": string,"tags": (string)[],"tiktok": string | null,"type": Database["public"]['Enums']["business_type"],"website": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "banner_url"?: string | null,"branch_count"?: never,"category_id"?: string | null,"description"?: string | null,"display_name"?: string | null,"home_city_id"?: string | null,"id"?: string | null,"instagram"?: string | null,"logo_url"?: string | null,"phone"?: string | null,"slug"?: string | null,"tags"?: (string)[] | null,"tiktok"?: string | null,"type"?: Database["public"]['Enums']["business_type"] | null,"website"?: string | null
                         }
                        Update: {
                           "banner_url"?: string | null,"branch_count"?: never,"category_id"?: string | null,"description"?: string | null,"display_name"?: string | null,"home_city_id"?: string | null,"id"?: string | null,"instagram"?: string | null,"logo_url"?: string | null,"phone"?: string | null,"slug"?: string | null,"tags"?: (string)[] | null,"tiktok"?: string | null,"type"?: Database["public"]['Enums']["business_type"] | null,"website"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "businesses_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "businesses_home_city_id_fkey"
      columns: ["home_city_id"]
isOneToOne: false
      referencedRelation: "cities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "businesses_home_city_id_fkey"
      columns: ["home_city_id"]
isOneToOne: false
      referencedRelation: "v_public_cities"
      referencedColumns: ["id"]
    }
                  ]
                },"v_public_cities": {
                  Row: {
                    "centre_lat": number | null,"centre_lng": number | null,"country_code": string,"currency": string,"founding_places_left": number | null,"guarantee_deadline": string | null,"guarantee_target": number | null,"id": string,"launch_at": string | null,"name": string,"slug": string,"status": Database["public"]['Enums']["city_status"],"timezone": string
                  }
                  ComputedFields: never
                  Insert: {
                           "centre_lat"?: never,"centre_lng"?: never,"country_code"?: string | null,"currency"?: string | null,"founding_places_left"?: never,"guarantee_deadline"?: string | null,"guarantee_target"?: never,"id"?: string | null,"launch_at"?: string | null,"name"?: string | null,"slug"?: string | null,"status"?: Database["public"]['Enums']["city_status"] | null,"timezone"?: string | null
                         }
                        Update: {
                           "centre_lat"?: never,"centre_lng"?: never,"country_code"?: string | null,"currency"?: string | null,"founding_places_left"?: never,"guarantee_deadline"?: string | null,"guarantee_target"?: never,"id"?: string | null,"launch_at"?: string | null,"name"?: string | null,"slug"?: string | null,"status"?: Database["public"]['Enums']["city_status"] | null,"timezone"?: string | null
                         }
                        Relationships: [
                    
                  ]
                },"v_public_events": {
                  Row: {
                    "address": string,"audience": Database["public"]['Enums']["audience"],"badge": Database["public"]['Enums']["event_badge"],"business_id": string | null,"description": string,"ends_at": string,"id": string,"image_url": string | null,"interested_count": number | null,"lat": number | null,"linked_offer_id": string | null,"lng": number | null,"starts_at": string,"terms": string | null,"title": string,"url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "address"?: string | null,"audience"?: Database["public"]['Enums']["audience"] | null,"badge"?: Database["public"]['Enums']["event_badge"] | null,"business_id"?: string | null,"description"?: string | null,"ends_at"?: string | null,"id"?: string | null,"image_url"?: string | null,"interested_count"?: never,"lat"?: never,"linked_offer_id"?: string | null,"lng"?: never,"starts_at"?: string | null,"terms"?: string | null,"title"?: string | null,"url"?: string | null
                         }
                        Update: {
                           "address"?: string | null,"audience"?: Database["public"]['Enums']["audience"] | null,"badge"?: Database["public"]['Enums']["event_badge"] | null,"business_id"?: string | null,"description"?: string | null,"ends_at"?: string | null,"id"?: string | null,"image_url"?: string | null,"interested_count"?: never,"lat"?: never,"linked_offer_id"?: string | null,"lng"?: never,"starts_at"?: string | null,"terms"?: string | null,"title"?: string | null,"url"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "events_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_linked_offer_id_fkey"
      columns: ["linked_offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "events_linked_offer_id_fkey"
      columns: ["linked_offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_linked_offer_id_fkey"
      columns: ["linked_offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"v_public_offer_branches": {
                  Row: {
                    "branch_id": string,"left_branch": number | null,"offer_id": string,"quantity": number | null,"sold_out": boolean | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "offer_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offer_branches_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "v_public_branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offer_branches_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "mv_offer_popularity_7d"
      referencedColumns: ["offer_id"]
    },{
      foreignKeyName: "offer_branches_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "offers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offer_branches_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "v_public_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"v_public_offers": {
                  Row: {
                    "age_18_plus": boolean,"allow_swipe": boolean,"audience": Database["public"]['Enums']["audience"],"business_id": string,"category_id": string | null,"check_method": Database["public"]['Enums']["check_method"],"cooldown_minutes": number,"description": string,"editors_pick": boolean,"ends_at": string | null,"featured_weight": number,"frequency": Database["public"]['Enums']["use_frequency"],"id": string,"image_url": string | null,"is_online": boolean | null,"left_shared": number | null,"quantity_mode": Database["public"]['Enums']["quantity_mode"],"redemption_mode": Database["public"]['Enums']["redemption_mode"],"reveal_only_at_branch": boolean,"starts_at": string,"status": Database["public"]['Enums']["content_status"],"terms": string,"title": string,"total_quantity": number | null,"valid_slots": NonNullable<Json>
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "offers_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offers_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "v_public_businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "offers_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "add_stamps":
{ Args: { "p_action_id": string,"p_actor": string,"p_branch": string,"p_count": number,"p_device": string,"p_template": string,"p_user": string }; Returns: Json
                           },
"admin_affiliate_import":
{ Args: { "p_rows": Json }; Returns: Json
                           },
"admin_apply_launch_schedule":
{ Args: { "p_city": string }; Returns: Json
                           },
"admin_case_message":
{ Args: { "p_body": string,"p_case": string,"p_set_status"?: Database["public"]['Enums']["case_status"],"p_visible_to": string }; Returns: Json
                           },
"admin_city_progress":
{ Args: { "p_city": string }; Returns: Json
                           },
"admin_edit_content":
{ Args: { "p_change_size"?: string,"p_changes": Json,"p_entity": string,"p_expected_version": number,"p_id": string,"p_reason": string }; Returns: Json
                           },
"admin_get_cases":
{ Args: { "p_assigned"?: string,"p_city"?: string,"p_cursor"?: string,"p_limit"?: number,"p_priority"?: Database["public"]['Enums']["case_priority"],"p_status"?: Database["public"]['Enums']["case_status"] }; Returns: Json
                           },
"admin_get_queue":
{ Args: { "p_city"?: string,"p_cursor"?: string,"p_limit"?: number,"p_type"?: string }; Returns: Json
                           },
"admin_mark_owner_verified":
{ Args: { "p_business": string,"p_method": string,"p_reason": string }; Returns: Json
                           },
"admin_mark_payout_paid":
{ Args: { "p_payout": string,"p_reference": string }; Returns: Json
                           },
"admin_moderate":
{ Args: { "p_action": string,"p_change_size"?: string,"p_changes"?: Json,"p_entity": string,"p_expected_version"?: number,"p_id": string,"p_note"?: string,"p_reason"?: string }; Returns: Json
                           },
"admin_payout_export":
{ Args: { "p_period": string }; Returns: Json
                           },
"admin_platform_stats":
{ Args: { "p_city"?: string,"p_from"?: string,"p_partner"?: string,"p_to"?: string,"p_university"?: string }; Returns: Json
                           },
"admin_resolve_case":
{ Args: { "p_actions"?: Json,"p_business_message"?: string,"p_case": string,"p_outcome": Database["public"]['Enums']["case_outcome"],"p_student_message"?: string,"p_upheld": boolean }; Returns: Json
                           },
"admin_resolve_domain_request":
{ Args: { "p_approve": boolean,"p_domain"?: string,"p_request": string,"p_university_id"?: string }; Returns: Json
                           },
"admin_restore_version":
{ Args: { "p_entity": string,"p_id": string,"p_reason": string,"p_version": number }; Returns: Json
                           },
"admin_revoke_strike":
{ Args: { "p_reason": string,"p_strike": string }; Returns: Json
                           },
"admin_search_students":
{ Args: { "p_cursor"?: string,"p_limit"?: number,"p_q": string }; Returns: Json
                           },
"admin_send_waitlist_launch_alert":
{ Args: { "p_city": string,"p_reason": string }; Returns: Json
                           },
"admin_set_admin":
{ Args: { "p_active"?: boolean,"p_role": Database["public"]['Enums']["admin_role"],"p_user": string }; Returns: Json
                           },
"admin_set_city_launch_date":
{ Args: { "p_city": string,"p_launch_at": string,"p_reason": string }; Returns: Json
                           },
"admin_set_plan":
{ Args: { "p_business": string,"p_plan"?: string,"p_plan_exception"?: boolean,"p_reason"?: string }; Returns: Json
                           },
"admin_set_user_status":
{ Args: { "p_reason": string,"p_status": string,"p_user": string }; Returns: Json
                           },
"admin_set_verification":
{ Args: { "p_action": string,"p_expires_at"?: string,"p_reason"?: string,"p_user": string }; Returns: Json
                           },
"admin_settle_branch_billing":
{ Args: { "p_branch": string,"p_outcome": string,"p_reason": string }; Returns: Json
                           },
"business_stats":
{ Args: { "p_branch"?: string,"p_business": string,"p_from": string,"p_to": string }; Returns: Json
                           },
"case_business_reply":
{ Args: { "p_body": string,"p_case": string,"p_mark_fixed"?: boolean }; Returns: Json
                           },
"case_student_reply":
{ Args: { "p_body": string,"p_case": string }; Returns: Json
                           },
"compute_feed":
{ Args: { "p_city"?: string,"p_filters"?: Json,"p_lat"?: number,"p_limit"?: number,"p_lng"?: number,"p_radius_m"?: number }; Returns: Json
                           },
"correct_stamps":
{ Args: { "p_action_id"?: string,"p_actor": string,"p_branch"?: string,"p_delta": number,"p_reason": string,"p_template": string,"p_user": string }; Returns: Json
                           },
"create_report":
{ Args: { "p_branch"?: string,"p_business"?: string,"p_comment"?: string,"p_context"?: Json,"p_offer"?: string,"p_photo_path"?: string,"p_reason": Database["public"]['Enums']["case_reason"],"p_redemption"?: string,"p_reporter": string }; Returns: Json
                           },
"duplicate_offer":
{ Args: { "p_branch_ids"?: (string)[],"p_client_ref"?: string,"p_offer_id": string }; Returns: Json
                           },
"get_billing_summary":
{ Args: { "p_business": string }; Returns: Json
                           },
"get_branch_page":
{ Args: { "p_branch_slug": string,"p_brand_slug": string }; Returns: Json
                           },
"get_brand_page":
{ Args: { "p_brand_slug": string }; Returns: Json
                           },
"get_business_cases":
{ Args: { "p_business_id": string,"p_case_id"?: string,"p_cursor"?: string,"p_limit"?: number,"p_status"?: string }; Returns: Json
                           },
"get_business_decisions":
{ Args: { "p_business_id": string }; Returns: Json
                           },
"get_client_settings":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_device_today":
{ Args: { "p_branch"?: string }; Returns: Json
                           },
"get_go_live_checklist":
{ Args: { "p_business": string }; Returns: Json
                           },
"get_my_business_context":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_my_history":
{ Args: { "p_before"?: string,"p_limit"?: number }; Returns: Json
                           },
"get_my_reports":
{ Args: { "p_cursor"?: string,"p_limit"?: number }; Returns: Json
                           },
"get_my_wallet":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_offer_detail":
{ Args: { "p_branch_id"?: string,"p_offer_id": string }; Returns: Json
                           },
"get_offer_state":
{ Args: { "p_branch"?: string,"p_offer": string }; Returns: Json
                           },
"get_partner_payout_details":
{ Args: { "p_partner": string }; Returns: Json
                           },
"map_branches":
{ Args: { "p_east": number,"p_filters"?: Json,"p_north": number,"p_south": number,"p_west": number,"p_zoom"?: number }; Returns: Json
                           },
"mark_all_notifications_read":
{ Args: { "p_business_id"?: string }; Returns: Json
                           },
"nearby_branches":
{ Args: { "p_lat": number,"p_limit"?: number,"p_lng": number,"p_radius_m"?: number }; Returns: {
              "branch_id": string,"branch_name": string,"branch_slug": string,"business_id": string,"business_name": string,"business_slug": string,"distance_m": number,"inside": boolean,"logo_url": string,"radius_m": number
            }[]
                           },
"owner_review_offer":
{ Args: { "p_approve": boolean,"p_note"?: string,"p_offer": string }; Returns: Json
                           },
"quick_create_offer":
{ Args: { "p_audience": Database["public"]['Enums']["audience"],"p_branch_ids"?: (string)[],"p_business_id": string,"p_fields": Json,"p_image_url": string,"p_options"?: Json,"p_submit"?: boolean,"p_template_key": string }; Returns: Json
                           },
"record_offer_view":
{ Args: { "p_offer": string,"p_session"?: string }; Returns: undefined
                           },
"redeem_offer":
{ Args: { "p_accuracy_m"?: number,"p_branch": string,"p_device"?: string,"p_distance_m"?: number,"p_geo_result"?: string,"p_idem": string,"p_method": Database["public"]['Enums']["redemption_method"],"p_offer": string,"p_scanned_by"?: string,"p_user": string }; Returns: Json
                           },
"redeem_reward":
{ Args: { "p_actor": string,"p_branch": string,"p_card": string,"p_device": string }; Returns: Json
                           },
"reveal_code":
{ Args: { "p_accuracy_m"?: number,"p_branch": string,"p_distance_m"?: number,"p_geo_result"?: string,"p_idem": string,"p_offer": string,"p_user": string }; Returns: Json
                           },
"search_offers":
{ Args: { "p_city"?: string,"p_lat"?: number,"p_limit"?: number,"p_lng"?: number,"p_offset"?: number,"p_q": string,"p_radius_m"?: number }; Returns: Json
                           },
"set_analytics_consent":
{ Args: { "p_granted": boolean,"p_source"?: string,"p_surface": string,"p_version": string }; Returns: Json
                           },
"set_business_marketing_opt_out":
{ Args: { "p_business": string,"p_opt_out": boolean }; Returns: Json
                           },
"set_loyalty":
{ Args: { "p_business": string,"p_enabled": boolean }; Returns: Json
                           },
"set_marketing_consent":
{ Args: { "p_granted": boolean }; Returns: Json
                           },
"set_offer_paused":
{ Args: { "p_offer": string,"p_paused": boolean }; Returns: Json
                           },
"set_template_paused":
{ Args: { "p_paused": boolean,"p_template": string }; Returns: Json
                           },
"submit_live_edit":
{ Args: { "p_changes": Json,"p_expected_version": number,"p_offer": string }; Returns: Json
                           },
"submit_offer":
{ Args: { "p_offer": string }; Returns: Json
                           },
"submit_punch_card_template":
{ Args: { "p_template": string }; Returns: Json
                           },
"svc_accept_invite":
{ Args: { "p_email": string,"p_full_name": string,"p_token": string,"p_user": string }; Returns: Json
                           },
"svc_add_branch":
{ Args: { "p_actor": string,"p_as_admin"?: boolean,"p_branch": Json,"p_business": string,"p_client_ref"?: string }; Returns: Json
                           },
"svc_add_email_suppression":
{ Args: { "p_email": string,"p_reason": string }; Returns: boolean
                           },
"svc_admin_create_business":
{ Args: { "p_actor": string,"p_branches": Json,"p_business": Json,"p_claim": Json,"p_client_ref": string,"p_offers": Json,"p_pre_approve": boolean,"p_reason": string }; Returns: Json
                           },
"svc_admin_import_businesses":
{ Args: { "p_actor": string,"p_dry_run": boolean,"p_file_hash": string,"p_rows": Json,"p_send_claims"?: boolean }; Returns: Json
                           },
"svc_admin_start_data_export":
{ Args: { "p_actor": string,"p_reason": string,"p_user": string }; Returns: Json
                           },
"svc_admin_user_signout":
{ Args: { "p_actor": string,"p_reason": string,"p_user": string }; Returns: Json
                           },
"svc_affiliate_click":
{ Args: { "p_offer": string,"p_platform": string,"p_user": string }; Returns: Json
                           },
"svc_analytics_identity":
{ Args: { "p_partner"?: string,"p_surface": string,"p_user": string }; Returns: Json
                           },
"svc_apply_founding_partner":
{ Args: { "p_amount_subtotal_minor": number,"p_reservation": string,"p_stripe_schedule"?: string,"p_stripe_session": string }; Returns: Json
                           },
"svc_apply_resend_event":
{ Args: { "p_emails": (string)[],"p_permanent"?: boolean,"p_type": string }; Returns: Json
                           },
"svc_assert_scanner":
{ Args: { "p_branch": string,"p_scanner": string,"p_staff_device": string }; Returns: Json
                           },
"svc_attach_checkout":
{ Args: { "p_customer": string,"p_reservation": string,"p_session": string }; Returns: undefined
                           },
"svc_attach_location_sample":
{ Args: { "p_outcome"?: string,"p_redemption"?: string,"p_sample": number,"p_user": string }; Returns: boolean
                           },
"svc_attach_referral":
{ Args: { "p_partner_code": string,"p_user": string }; Returns: Json
                           },
"svc_backup_devices":
{ Args: { "p_member_code": string }; Returns: {
              "device_id": string,"user_id": string
            }[]
                           },
"svc_begin_schedule_shift":
{ Args: { "p_generation": number,"p_id": number }; Returns: Json
                           },
"svc_branch_billing_quote":
{ Args: { "p_branch": string }; Returns: Json
                           },
"svc_business_signup":
{ Args: { "p_branch": Json,"p_business_phone"?: string,"p_category": string,"p_display_name": string,"p_email": string,"p_full_name": string,"p_is_owner": boolean,"p_phone": string,"p_role_title"?: string,"p_slug": string,"p_type": Database["public"]['Enums']["business_type"],"p_user": string,"p_website"?: string }; Returns: Json
                           },
"svc_business_submit":
{ Args: { "p_actor": string,"p_business": string }; Returns: Json
                           },
"svc_can_edit_media":
{ Args: { "p_actor": string,"p_entity": string,"p_id": string }; Returns: boolean
                           },
"svc_cancel_account_deletion":
{ Args: { "p_user": string }; Returns: Json
                           },
"svc_check_message":
{ Args: { "p_business"?: string,"p_type": string,"p_user": string,"p_waitlist"?: string }; Returns: Json
                           },
"svc_claim_device_link":
{ Args: { "p_device_auth": string,"p_nonce": string }; Returns: Json
                           },
"svc_claim_messages":
{ Args: { "p_limit"?: number }; Returns: unknown[]
                          SetofOptions: {
        from: "*"
        to: "message_queue"
        isOneToOne: false
        isSetofReturn: true
      } },
"svc_claim_resend_event":
{ Args: { "p_event_id": string,"p_type": string }; Returns: string
                           },
"svc_claim_stripe_event":
{ Args: { "p_event_id": string,"p_type": string }; Returns: string
                           },
"svc_close_business":
{ Args: { "p_actor": string,"p_business": string }; Returns: Json
                           },
"svc_confirm_analytics_deletion":
{ Args: { "p_analytics_id": string,"p_error_code"?: string,"p_ok": boolean }; Returns: boolean
                           },
"svc_confirm_storage_deletion":
{ Args: { "p_error_code"?: string,"p_id": number,"p_ok": boolean }; Returns: boolean
                           },
"svc_confirm_uni_code":
{ Args: { "p_code": string,"p_user": string,"p_verification": string }; Returns: Json
                           },
"svc_consume_qr_token":
{ Args: { "p_device": string,"p_nonce": string,"p_win": number }; Returns: boolean
                           },
"svc_correct_stamps":
{ Args: { "p_action_id": string,"p_actor": string,"p_branch": string,"p_delta": number,"p_member_code": string,"p_reason": string,"p_session": string,"p_template": string }; Returns: Json
                           },
"svc_create_device_link":
{ Args: { "p_actor": string,"p_branch": string,"p_name": string }; Returns: Json
                           },
"svc_create_invite":
{ Args: { "p_actor": string,"p_branch_ids"?: (string)[],"p_business": string,"p_channel"?: string,"p_days"?: number,"p_email": string,"p_kind": string }; Returns: Json
                           },
"svc_decide_appeal":
{ Args: { "p_actor": string,"p_appeal": string,"p_outcome": string,"p_written_reply": string }; Returns: Json
                           },
"svc_decide_join_brand":
{ Args: { "p_actor": string,"p_approve": boolean,"p_request": string }; Returns: Json
                           },
"svc_device_secret":
{ Args: { "p_device": string }; Returns: string
                           },
"svc_device_secret_status":
{ Args: { "p_device": string }; Returns: {
              "device_status": string,"profile_status": Database["public"]['Enums']["account_status"],"secret": string,"user_id": string
            }[]
                           },
"svc_email_suppressed":
{ Args: { "p_email": string }; Returns: boolean
                           },
"svc_erase_partner_account":
{ Args: { "p_actor": string,"p_partner": string,"p_reason": string }; Returns: Json
                           },
"svc_export_user_data":
{ Args: { "p_user": string }; Returns: Json
                           },
"svc_finish_data_export":
{ Args: { "p_actor": string,"p_export": string,"p_ok": boolean,"p_reason"?: string }; Returns: Json
                           },
"svc_finish_message":
{ Args: { "p_blank_payload"?: boolean,"p_defer_until"?: string,"p_error"?: string,"p_id": number,"p_status": string }; Returns: undefined
                           },
"svc_finish_resend_event":
{ Args: { "p_error"?: string,"p_id": string }; Returns: undefined
                           },
"svc_finish_schedule_shift":
{ Args: { "p_error_code"?: string,"p_generation"?: number,"p_id": number,"p_outcome": string }; Returns: string
                           },
"svc_finish_stripe_event":
{ Args: { "p_error"?: string,"p_id": string }; Returns: undefined
                           },
"svc_flag_dispute":
{ Args: { "p_amount_minor": number,"p_business": string,"p_charge": string,"p_reason": string }; Returns: Json
                           },
"svc_geofence_result":
{ Args: { "p_accuracy_m": number,"p_branch": string,"p_lat": number,"p_lng": number,"p_mocked"?: boolean }; Returns: {
              "distance_m": number,"result": string
            }[]
                           },
"svc_guarantee_targets":
{ Args: { "p_city": string }; Returns: {
              "business_id": string,"current_period_end": string,"stripe_schedule_id": string,"stripe_subscription_id": string,"year1_end_at": string
            }[]
                           },
"svc_health":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"svc_hit_rate_limit":
{ Args: { "p_key": string,"p_max": number,"p_window_s": number }; Returns: boolean
                           },
"svc_idempotency_claim":
{ Args: { "p_endpoint": string,"p_key": string,"p_request_hash": string,"p_user": string }; Returns: Json
                           },
"svc_idempotency_get":
{ Args: { "p_endpoint": string,"p_key": string,"p_user": string }; Returns: Json
                           },
"svc_idempotency_put":
{ Args: { "p_endpoint": string,"p_key": string,"p_request_hash": string,"p_response": Json,"p_status_code": number,"p_user": string }; Returns: boolean
                           },
"svc_idempotency_release":
{ Args: { "p_endpoint": string,"p_key": string,"p_request_hash": string,"p_user": string }; Returns: boolean
                           },
"svc_job_heartbeat":
{ Args: { "p_details"?: Json,"p_job": string,"p_status": string }; Returns: undefined
                           },
"svc_ledger_ids_to_redelete":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"svc_log_message":
{ Args: { "p_business": string,"p_channel": Database["public"]['Enums']["notification_channel"],"p_counts"?: boolean,"p_provider"?: string,"p_queue": number,"p_reason"?: string,"p_status": string,"p_type": string,"p_user": string }; Returns: undefined
                           },
"svc_mark_guarantee_extended":
{ Args: { "p_business": string,"p_new_period_end": string }; Returns: undefined
                           },
"svc_media_access":
{ Args: { "p_actor": string,"p_entity": string,"p_target": string }; Returns: Json
                           },
"svc_online_offer_click":
{ Args: { "p_idem": string,"p_offer": string,"p_user": string }; Returns: Json
                           },
"svc_open_scan_session":
{ Args: { "p_branch": string,"p_offer"?: string,"p_scanner": string,"p_student": string,"p_token_type": string }; Returns: Json
                           },
"svc_open_training_session":
{ Args: { "p_branch": string,"p_scanner": string }; Returns: Json
                           },
"svc_partner_apply":
{ Args: { "p_age_18_confirmed"?: boolean,"p_city": string,"p_code": string,"p_email": string,"p_name": string,"p_reach"?: string,"p_social"?: Json,"p_terms_version"?: string,"p_type": Database["public"]['Enums']["partner_type"],"p_university": string,"p_user": string }; Returns: Json
                           },
"svc_pending_analytics_deletions":
{ Args: { "p_limit"?: number }; Returns: {
              "analytics_id": string,"attempts": number,"requested_at": string,"subject_kind": string
            }[]
                           },
"svc_pending_schedule_shifts":
{ Args: { "p_city"?: string,"p_limit"?: number }; Returns: {
              "attempts": number,"business_id": string,"generation": number,"id": number,"stripe_schedule_id": string,"subscription_id": string,"target_start_at": string
            }[]
                           },
"svc_pending_storage_deletions":
{ Args: { "p_limit"?: number }; Returns: {
              "attempts": number,"bucket": string,"id": number,"path": string,"reason": string
            }[]
                           },
"svc_prepare_account_deletion":
{ Args: { "p_user": string }; Returns: Json
                           },
"svc_profile_bootstrap":
{ Args: { "p_dob": string,"p_email": string,"p_first_name": string,"p_home_city"?: string,"p_installation_hash"?: string,"p_last_name": string,"p_marketing"?: boolean,"p_partner_code"?: string,"p_privacy_version"?: string,"p_source"?: string,"p_student_intent": boolean,"p_terms_version": string,"p_user": string }; Returns: Json
                           },
"svc_queue_branch_billing_manual":
{ Args: { "p_branch": string }; Returns: Json
                           },
"svc_queue_retention_storage":
{ Args: { "p_limit"?: number }; Returns: number
                           },
"svc_reclaim_stale_messages":
{ Args: { "p_older_than_minutes"?: number }; Returns: number
                           },
"svc_record_location_sample":
{ Args: { "p_accuracy_m": number,"p_branch": string,"p_is_mocked": boolean,"p_lat": number,"p_lng": number,"p_outcome": string,"p_user": string }; Returns: number
                           },
"svc_record_refund":
{ Args: { "p_amount_refunded_minor": number,"p_refunded_at"?: string,"p_stripe_invoice": string }; Returns: Json
                           },
"svc_record_stripe_event":
{ Args: { "p_id": string,"p_type": string }; Returns: boolean
                           },
"svc_recover_owner":
{ Args: { "p_actor": string,"p_business": string,"p_checks": (string)[],"p_evidence": Json,"p_new_email": string,"p_reason": string,"p_request_key": string,"p_user": string }; Returns: Json
                           },
"svc_register_device":
{ Args: { "p_app_version"?: string,"p_installation_id": string,"p_label"?: string,"p_platform": string,"p_user": string }; Returns: Json
                           },
"svc_remove_team_member":
{ Args: { "p_actor": string,"p_reason"?: string,"p_team_member": string }; Returns: Json
                           },
"svc_request_account_deletion":
{ Args: { "p_user": string }; Returns: Json
                           },
"svc_request_join_brand":
{ Args: { "p_branch": Json,"p_business": string,"p_email": string,"p_full_name": string,"p_phone"?: string,"p_user": string }; Returns: Json
                           },
"svc_reserve_fp_place":
{ Args: { "p_actor": string,"p_business": string }; Returns: Json
                           },
"svc_revalidate_tags":
{ Args: { "p_entity": string,"p_id": string }; Returns: (string)[]
                           },
"svc_revoke_device":
{ Args: { "p_actor": string,"p_as_admin"?: boolean,"p_device": string }; Returns: Json
                           },
"svc_revoke_student_device":
{ Args: { "p_device": string,"p_user": string }; Returns: Json
                           },
"svc_scan_redeem":
{ Args: { "p_idem": string,"p_offer": string,"p_scanner": string,"p_session": string }; Returns: Json
                           },
"svc_scan_reward":
{ Args: { "p_card": string,"p_scanner": string,"p_session": string }; Returns: Json
                           },
"svc_scan_session_replay":
{ Args: { "p_scanner": string,"p_session": string }; Returns: Json
                           },
"svc_scan_stamp":
{ Args: { "p_action_id": string,"p_count": number,"p_scanner": string,"p_session": string,"p_template": string }; Returns: Json
                           },
"svc_set_branch_billing":
{ Args: { "p_branch": string,"p_extra_locations"?: number,"p_outcome"?: string,"p_pending": boolean }; Returns: Json
                           },
"svc_set_branch_status":
{ Args: { "p_active": boolean,"p_actor": string,"p_as_admin"?: boolean,"p_branch": string,"p_reason"?: string }; Returns: Json
                           },
"svc_set_business_vat":
{ Args: { "p_stripe_customer": string,"p_vat_number": string }; Returns: Json
                           },
"svc_set_fp_schedule":
{ Args: { "p_business": string,"p_stripe_schedule": string }; Returns: Json
                           },
"svc_set_loyalty_state":
{ Args: { "p_actor"?: string,"p_business": string,"p_enabled": boolean,"p_request"?: string }; Returns: Json
                           },
"svc_set_partner_payout_details":
{ Args: { "p_details": Json,"p_method": string,"p_partner": string,"p_user": string }; Returns: Json
                           },
"svc_sign_out_all":
{ Args: { "p_user": string }; Returns: Json
                           },
"svc_staff_user_cleanup_check":
{ Args: { "p_user": string }; Returns: Json
                           },
"svc_start_uni_verification":
{ Args: { "p_email": string,"p_user": string }; Returns: Json
                           },
"svc_submit_appeal":
{ Args: { "p_actor": string,"p_appellant_id": string,"p_appellant_type": string,"p_body": string,"p_subject_id": string,"p_subject_type": string }; Returns: Json
                           },
"svc_submit_privacy_complaint":
{ Args: { "p_body": string,"p_email": string,"p_subject": string,"p_user": string }; Returns: Json
                           },
"svc_suggest_business":
{ Args: { "p_business_name": string,"p_city_id": string,"p_google_place_id": string,"p_reason": string,"p_source": string,"p_user": string }; Returns: Json
                           },
"svc_sync_fp_schedule":
{ Args: { "p_business": string,"p_status": string,"p_stripe_schedule": string }; Returns: Json
                           },
"svc_sync_subscription":
{ Args: { "p_business": string,"p_cancel_at_period_end": boolean,"p_discount_pct": number,"p_extra_locations": number,"p_loyalty": boolean,"p_period_end": string,"p_period_start": string,"p_plan": Database["public"]['Enums']["plan_code"],"p_schedule"?: string,"p_status": Database["public"]['Enums']["subscription_status"],"p_stripe_subscription": string }; Returns: Json
                           },
"svc_training_action":
{ Args: { "p_action": Json,"p_scanner": string,"p_session": string }; Returns: Json
                           },
"svc_training_session_replay":
{ Args: { "p_scanner": string,"p_session": string }; Returns: Json
                           },
"svc_undo":
{ Args: { "p_action_id": string,"p_actor": string }; Returns: Json
                           },
"svc_upsert_invoice":
{ Args: { "p_amount_due": number,"p_amount_paid": number,"p_brand_deal"?: string,"p_business": string,"p_currency": string,"p_hosted_url": string,"p_issued_at": string,"p_kind": string,"p_number": string,"p_paid_at": string,"p_pdf_url": string,"p_period_end": string,"p_period_start": string,"p_status": string,"p_stripe_invoice": string,"p_stripe_subscription": string,"p_tax": number }; Returns: Json
                           },
"svc_waitlist_alert_withdraw":
{ Args: { "p_source": string,"p_user": string,"p_waitlist": string }; Returns: Json
                           },
"svc_waitlist_join":
{ Args: { "p_alert_opt_in": boolean,"p_city_id": string,"p_city_name": string,"p_consent_version": string,"p_email": string,"p_general_updates_opt_in"?: boolean,"p_source": string,"p_user": string }; Returns: Json
                           },
"touch_activity":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"undo_action":
{ Args: { "p_action_id": string,"p_actor": string,"p_device"?: string }; Returns: Json
                           },
"you_are_here":
{ Args: { "p_accuracy_m"?: number,"p_lat": number,"p_lng": number }; Returns: Json
                           }
          }
          Enums: {
            "account_status": "active"|"suspended"|"banned"|"pending_deletion","admin_role": "super_admin"|"moderator"|"support"|"sales"|"finance","audience": "students_only"|"everyone","branch_status": "pending"|"active"|"deactivated"|"moved","business_status": "pending"|"approved"|"rejected"|"suspended","business_type": "independent"|"chain","campus_status": "active"|"onboarding"|"inactive","case_outcome": "business_fixed"|"info_corrected"|"not_upheld"|"duplicate","case_priority": "high"|"normal","case_reason": "store_refused"|"not_as_described"|"closed_or_moved"|"wrong_info"|"inappropriate"|"staff_behaviour"|"other","case_status": "received"|"investigating"|"waiting_business"|"waiting_student"|"resolved"|"closed","change_source": "business"|"admin"|"system","check_method": "swipe"|"offer_scan"|"till_code"|"online_link"|"online_code"|"unique_code","city_status": "pre_launch"|"live"|"paused","content_status": "draft"|"awaiting_owner"|"pending_review"|"changes_requested"|"rejected"|"scheduled"|"live"|"sold_out"|"paused"|"ended"|"archived","earning_status": "pending"|"held"|"available"|"paid"|"rejected"|"expired_converted","event_badge": "popup"|"meetup"|"social","lead_stage": "new"|"contacted"|"interested"|"signed"|"live"|"lost","notification_channel": "push"|"inbox"|"email","partner_status": "applied"|"active"|"paused"|"suspended"|"rejected","partner_type": "society"|"ambassador"|"individual"|"brand","payout_status": "due"|"paid"|"failed","plan_code": "free"|"founding_partner"|"pro","punch_card_status": "active"|"reward_ready"|"completed"|"expired"|"frozen","quality_standing": "good"|"at_risk"|"restricted","quantity_mode": "shared"|"per_branch","redemption_method": "swipe"|"offer_scan"|"id_scan"|"till_code_reveal"|"online_click"|"online_code_reveal"|"unique_code_reveal","redemption_mode": "swipe"|"staff_scan"|"both"|"code","subscription_status": "active"|"past_due"|"cancelled"|"free","team_role": "owner"|"manager","use_frequency": "first_visit"|"daily"|"weekly"|"unlimited","user_tier": "member"|"verified_student"|"alumni","verification_method": "uni_email"|"student_id","verification_status": "pending"|"verified"|"rejected"|"expired"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "account_status": ["active", "suspended", "banned", "pending_deletion"],"admin_role": ["super_admin", "moderator", "support", "sales", "finance"],"audience": ["students_only", "everyone"],"branch_status": ["pending", "active", "deactivated", "moved"],"business_status": ["pending", "approved", "rejected", "suspended"],"business_type": ["independent", "chain"],"campus_status": ["active", "onboarding", "inactive"],"case_outcome": ["business_fixed", "info_corrected", "not_upheld", "duplicate"],"case_priority": ["high", "normal"],"case_reason": ["store_refused", "not_as_described", "closed_or_moved", "wrong_info", "inappropriate", "staff_behaviour", "other"],"case_status": ["received", "investigating", "waiting_business", "waiting_student", "resolved", "closed"],"change_source": ["business", "admin", "system"],"check_method": ["swipe", "offer_scan", "till_code", "online_link", "online_code", "unique_code"],"city_status": ["pre_launch", "live", "paused"],"content_status": ["draft", "awaiting_owner", "pending_review", "changes_requested", "rejected", "scheduled", "live", "sold_out", "paused", "ended", "archived"],"earning_status": ["pending", "held", "available", "paid", "rejected", "expired_converted"],"event_badge": ["popup", "meetup", "social"],"lead_stage": ["new", "contacted", "interested", "signed", "live", "lost"],"notification_channel": ["push", "inbox", "email"],"partner_status": ["applied", "active", "paused", "suspended", "rejected"],"partner_type": ["society", "ambassador", "individual", "brand"],"payout_status": ["due", "paid", "failed"],"plan_code": ["free", "founding_partner", "pro"],"punch_card_status": ["active", "reward_ready", "completed", "expired", "frozen"],"quality_standing": ["good", "at_risk", "restricted"],"quantity_mode": ["shared", "per_branch"],"redemption_method": ["swipe", "offer_scan", "id_scan", "till_code_reveal", "online_click", "online_code_reveal", "unique_code_reveal"],"redemption_mode": ["swipe", "staff_scan", "both", "code"],"subscription_status": ["active", "past_due", "cancelled", "free"],"team_role": ["owner", "manager"],"use_frequency": ["first_visit", "daily", "weekly", "unlimited"],"user_tier": ["member", "verified_student", "alumni"],"verification_method": ["uni_email", "student_id"],"verification_status": ["pending", "verified", "rejected", "expired"]
          }
        }
} as const
