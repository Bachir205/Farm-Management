export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      farm_invites: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          code: string
          created_at: string
          created_by: string
          expires_at: string
          farm_id: string
          id: string
          member_name: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          code?: string
          created_at?: string
          created_by?: string
          expires_at?: string
          farm_id: string
          id?: string
          member_name: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          code?: string
          created_at?: string
          created_by?: string
          expires_at?: string
          farm_id?: string
          id?: string
          member_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "farm_invites_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
        ]
      }
      farm_members: {
        Row: {
          created_at: string
          deleted_at: string | null
          farm_id: string
          name: string | null
          role: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          farm_id: string
          name?: string | null
          role?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          farm_id?: string
          name?: string | null
          role?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "farm_members_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
        ]
      }
      farm_task_animals: {
        Row: {
          created_at: string
          deleted_at: string | null
          done_at: string | null
          done_by: string | null
          farm_id: string
          health_record_id: string | null
          id: string
          sheep_id: string
          task_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          done_at?: string | null
          done_by?: string | null
          farm_id: string
          health_record_id?: string | null
          id?: string
          sheep_id: string
          task_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          done_at?: string | null
          done_by?: string | null
          farm_id?: string
          health_record_id?: string | null
          id?: string
          sheep_id?: string
          task_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "farm_task_animals_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "farm_task_animals_health_fkey"
            columns: ["health_record_id", "sheep_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep_health_records"
            referencedColumns: ["id", "sheep_id", "farm_id"]
          },
          {
            foreignKeyName: "farm_task_animals_sheep_fkey"
            columns: ["sheep_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "farm_task_animals_task_fkey"
            columns: ["task_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "farm_tasks"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      farm_tasks: {
        Row: {
          also_noted: string | null
          assigned_by: string | null
          assigned_to: string | null
          completed_at: string | null
          completed_by: string | null
          created_at: string
          deleted_at: string | null
          due_at: string | null
          due_on: string
          farm_id: string
          health_kind: string | null
          health_next_due_on: string | null
          health_title: string | null
          health_withdrawal_until: string | null
          id: string
          important: boolean
          kind: string
          my_word: string | null
          note_id: string | null
          notes: string | null
          notes_by: string | null
          plan_id: string | null
          planned_act: string | null
          planned_after: string | null
          planned_item_id: string | null
          remind_before: number | null
          repeat_days: number | null
          species: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          also_noted?: string | null
          assigned_by?: string | null
          assigned_to?: string | null
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          deleted_at?: string | null
          due_at?: string | null
          due_on: string
          farm_id: string
          health_kind?: string | null
          health_next_due_on?: string | null
          health_title?: string | null
          health_withdrawal_until?: string | null
          id?: string
          important?: boolean
          kind: string
          my_word?: string | null
          note_id?: string | null
          notes?: string | null
          notes_by?: string | null
          plan_id?: string | null
          planned_act?: string | null
          planned_after?: string | null
          planned_item_id?: string | null
          remind_before?: number | null
          repeat_days?: number | null
          species?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          also_noted?: string | null
          assigned_by?: string | null
          assigned_to?: string | null
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          deleted_at?: string | null
          due_at?: string | null
          due_on?: string
          farm_id?: string
          health_kind?: string | null
          health_next_due_on?: string | null
          health_title?: string | null
          health_withdrawal_until?: string | null
          id?: string
          important?: boolean
          kind?: string
          my_word?: string | null
          note_id?: string | null
          notes?: string | null
          notes_by?: string | null
          plan_id?: string | null
          planned_act?: string | null
          planned_after?: string | null
          planned_item_id?: string | null
          remind_before?: number | null
          repeat_days?: number | null
          species?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "farm_tasks_assigned_fkey"
            columns: ["farm_id", "assigned_to"]
            isOneToOne: false
            referencedRelation: "farm_members"
            referencedColumns: ["farm_id", "user_id"]
          },
          {
            foreignKeyName: "farm_tasks_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
        ]
      }
      farms: {
        Row: {
          created_at: string
          deleted_at: string | null
          id: string
          name: string
          owner_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          name: string
          owner_id?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          name?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      feed_items: {
        Row: {
          created_at: string
          deleted_at: string | null
          farm_id: string
          id: string
          low_stock_days: number
          name: string
          notes: string | null
          pack_size: number | null
          pack_unit: string | null
          species: string | null
          stopped_on: string | null
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          farm_id: string
          id?: string
          low_stock_days?: number
          name: string
          notes?: string | null
          pack_size?: number | null
          pack_unit?: string | null
          species?: string | null
          stopped_on?: string | null
          unit: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          farm_id?: string
          id?: string
          low_stock_days?: number
          name?: string
          notes?: string | null
          pack_size?: number | null
          pack_unit?: string | null
          species?: string | null
          stopped_on?: string | null
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_items_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_movements: {
        Row: {
          also_noted: string | null
          counted_after: number | null
          created_at: string
          deleted_at: string | null
          done_by: string | null
          farm_id: string
          feed_item_id: string
          happened_at: string | null
          id: string
          kind: string
          my_word: string | null
          note_id: string | null
          noted_with: string | null
          notes: string | null
          on_hand: number | null
          quantity: number
          recorded_on: string
          species: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          also_noted?: string | null
          counted_after?: number | null
          created_at?: string
          deleted_at?: string | null
          done_by?: string | null
          farm_id: string
          feed_item_id: string
          happened_at?: string | null
          id?: string
          kind: string
          my_word?: string | null
          note_id?: string | null
          noted_with?: string | null
          notes?: string | null
          on_hand?: number | null
          quantity: number
          recorded_on?: string
          species?: string | null
          updated_at?: string
        }
        Update: {
          also_noted?: string | null
          counted_after?: number | null
          created_at?: string
          deleted_at?: string | null
          done_by?: string | null
          farm_id?: string
          feed_item_id?: string
          happened_at?: string | null
          id?: string
          kind?: string
          my_word?: string | null
          note_id?: string | null
          noted_with?: string | null
          notes?: string | null
          on_hand?: number | null
          quantity?: number
          recorded_on?: string
          species?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_movements_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_movements_item_fkey"
            columns: ["feed_item_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "feed_items"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      feed_purchase_costs: {
        Row: {
          created_at: string
          deleted_at: string | null
          farm_id: string
          movement_id: string
          total_cost: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          farm_id: string
          movement_id: string
          total_cost: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          farm_id?: string
          movement_id?: string
          total_cost?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_purchase_costs_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_purchase_costs_movement_fkey"
            columns: ["movement_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "feed_movements"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      feed_round_items: {
        Row: {
          created_at: string
          deleted_at: string | null
          farm_id: string
          feed_item_id: string
          id: string
          place: number
          quantity: number
          round_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          farm_id: string
          feed_item_id: string
          id?: string
          place?: number
          quantity: number
          round_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          farm_id?: string
          feed_item_id?: string
          id?: string
          place?: number
          quantity?: number
          round_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_round_items_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_round_items_item_fkey"
            columns: ["feed_item_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "feed_items"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "feed_round_items_round_fkey"
            columns: ["round_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "feed_rounds"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      feed_rounds: {
        Row: {
          created_at: string
          deleted_at: string | null
          farm_id: string
          id: string
          name: string
          notes: string | null
          species: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          farm_id: string
          id?: string
          name: string
          notes?: string | null
          species?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          farm_id?: string
          id?: string
          name?: string
          notes?: string | null
          species?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_rounds_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_entries: {
        Row: {
          amount: number
          category: string
          created_at: string
          deleted_at: string | null
          entered_on: string | null
          farm_id: string
          health_record_id: string | null
          id: string
          kind: string
          notes: string | null
          replaces_id: string | null
          sale_terms_id: string | null
          sheep_id: string | null
          species: string | null
          updated_at: string
          upkeep_item_id: string | null
          upkeep_record_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          category: string
          created_at?: string
          deleted_at?: string | null
          entered_on?: string | null
          farm_id: string
          health_record_id?: string | null
          id?: string
          kind: string
          notes?: string | null
          replaces_id?: string | null
          sale_terms_id?: string | null
          sheep_id?: string | null
          species?: string | null
          updated_at?: string
          upkeep_item_id?: string | null
          upkeep_record_id?: string | null
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string
          deleted_at?: string | null
          entered_on?: string | null
          farm_id?: string
          health_record_id?: string | null
          id?: string
          kind?: string
          notes?: string | null
          replaces_id?: string | null
          sale_terms_id?: string | null
          sheep_id?: string | null
          species?: string | null
          updated_at?: string
          upkeep_item_id?: string | null
          upkeep_record_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_entries_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_entries_health_record_fkey"
            columns: ["health_record_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep_health_records"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "finance_entries_replaces_fkey"
            columns: ["replaces_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "finance_entries"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "finance_entries_sheep_fkey"
            columns: ["sheep_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "finance_entries_upkeep_item_fkey"
            columns: ["upkeep_item_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "upkeep_items"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "finance_entries_upkeep_record_fkey"
            columns: ["upkeep_record_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "upkeep_records"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          breeding: boolean | null
          breeding_days: number | null
          cleaning: boolean | null
          cleaning_days: number | null
          created_at: string
          enabled: boolean | null
          equipment: boolean | null
          equipment_days: number | null
          evening_at: string | null
          farm_id: string
          health: boolean | null
          health_days: number | null
          keep_days: number | null
          money: boolean | null
          money_days: number | null
          money_details: boolean | null
          money_monthly: boolean | null
          morning: boolean | null
          morning_at: string | null
          quiet_from: string | null
          quiet_until: string | null
          stocks: boolean | null
          task_days: number | null
          tasks: boolean | null
          time_zone: string | null
          updated_at: string
          urgent: boolean | null
          urgent_anytime: boolean | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          breeding?: boolean | null
          breeding_days?: number | null
          cleaning?: boolean | null
          cleaning_days?: number | null
          created_at?: string
          enabled?: boolean | null
          equipment?: boolean | null
          equipment_days?: number | null
          evening_at?: string | null
          farm_id: string
          health?: boolean | null
          health_days?: number | null
          keep_days?: number | null
          money?: boolean | null
          money_days?: number | null
          money_details?: boolean | null
          money_monthly?: boolean | null
          morning?: boolean | null
          morning_at?: string | null
          quiet_from?: string | null
          quiet_until?: string | null
          stocks?: boolean | null
          task_days?: number | null
          tasks?: boolean | null
          time_zone?: string | null
          updated_at?: string
          urgent?: boolean | null
          urgent_anytime?: boolean | null
          user_id: string
        }
        Update: {
          breeding?: boolean | null
          breeding_days?: number | null
          cleaning?: boolean | null
          cleaning_days?: number | null
          created_at?: string
          enabled?: boolean | null
          equipment?: boolean | null
          equipment_days?: number | null
          evening_at?: string | null
          farm_id?: string
          health?: boolean | null
          health_days?: number | null
          keep_days?: number | null
          money?: boolean | null
          money_days?: number | null
          money_details?: boolean | null
          money_monthly?: boolean | null
          morning?: boolean | null
          morning_at?: string | null
          quiet_from?: string | null
          quiet_until?: string | null
          stocks?: boolean | null
          task_days?: number | null
          tasks?: boolean | null
          time_zone?: string | null
          updated_at?: string
          urgent?: boolean | null
          urgent_anytime?: boolean | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_preferences_member_fkey"
            columns: ["farm_id", "user_id"]
            isOneToOne: true
            referencedRelation: "farm_members"
            referencedColumns: ["farm_id", "user_id"]
          },
        ]
      }
      notifications: {
        Row: {
          animals: string | null
          asked_by: string | null
          category: string
          created_at: string
          day: string | null
          details: string
          dismissed_at: string | null
          farm_id: string
          id: string
          item_key: string
          kind: string
          opened_at: string | null
          priority: string
          read_at: string | null
          resolved_at: string | null
          stage: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          animals?: string | null
          asked_by?: string | null
          category: string
          created_at?: string
          day?: string | null
          details: string
          dismissed_at?: string | null
          farm_id: string
          id?: string
          item_key: string
          kind: string
          opened_at?: string | null
          priority: string
          read_at?: string | null
          resolved_at?: string | null
          stage: string
          updated_at?: string
          user_id: string
        }
        Update: {
          animals?: string | null
          asked_by?: string | null
          category?: string
          created_at?: string
          day?: string | null
          details?: string
          dismissed_at?: string | null
          farm_id?: string
          id?: string
          item_key?: string
          kind?: string
          opened_at?: string | null
          priority?: string
          read_at?: string | null
          resolved_at?: string | null
          stage?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_member_fkey"
            columns: ["farm_id", "user_id"]
            isOneToOne: false
            referencedRelation: "farm_members"
            referencedColumns: ["farm_id", "user_id"]
          },
        ]
      }
      push_tokens: {
        Row: {
          app_level: number
          created_at: string
          device_id: string
          farm_id: string
          id: string
          language: string
          own_reminders: string[]
          platform: string
          sound: boolean
          time_zone: string | null
          token: string
          updated_at: string
          user_id: string
          vibration: boolean
        }
        ComputedFields: never
        Insert: {
          app_level?: number
          created_at?: string
          device_id: string
          farm_id: string
          id?: string
          language?: string
          own_reminders?: string[]
          platform: string
          sound?: boolean
          time_zone?: string | null
          token: string
          updated_at?: string
          user_id: string
          vibration?: boolean
        }
        Update: {
          app_level?: number
          created_at?: string
          device_id?: string
          farm_id?: string
          id?: string
          language?: string
          own_reminders?: string[]
          platform?: string
          sound?: boolean
          time_zone?: string | null
          token?: string
          updated_at?: string
          user_id?: string
          vibration?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "push_tokens_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
        ]
      }
      sheep: {
        Row: {
          birth_date: string | null
          body_length_cm: number | null
          breed: string | null
          colors: string | null
          created_at: string
          dam_id: string | null
          death_date: string | null
          deleted_at: string | null
          farm_id: string
          height_cm: number | null
          id: string
          name: string | null
          notes: string | null
          photo_path: string | null
          purchase_date: string | null
          sale_date: string | null
          sale_id: string | null
          sex: Database["public"]["Enums"]["sheep_sex"]
          sire_id: string | null
          status: Database["public"]["Enums"]["sheep_status"]
          tag_number: string
          traits: string | null
          updated_at: string
          width_cm: number | null
        }
        ComputedFields: never
        Insert: {
          birth_date?: string | null
          body_length_cm?: number | null
          breed?: string | null
          colors?: string | null
          created_at?: string
          dam_id?: string | null
          death_date?: string | null
          deleted_at?: string | null
          farm_id: string
          height_cm?: number | null
          id?: string
          name?: string | null
          notes?: string | null
          photo_path?: string | null
          purchase_date?: string | null
          sale_date?: string | null
          sale_id?: string | null
          sex: Database["public"]["Enums"]["sheep_sex"]
          sire_id?: string | null
          status?: Database["public"]["Enums"]["sheep_status"]
          tag_number: string
          traits?: string | null
          updated_at?: string
          width_cm?: number | null
        }
        Update: {
          birth_date?: string | null
          body_length_cm?: number | null
          breed?: string | null
          colors?: string | null
          created_at?: string
          dam_id?: string | null
          death_date?: string | null
          deleted_at?: string | null
          farm_id?: string
          height_cm?: number | null
          id?: string
          name?: string | null
          notes?: string | null
          photo_path?: string | null
          purchase_date?: string | null
          sale_date?: string | null
          sale_id?: string | null
          sex?: Database["public"]["Enums"]["sheep_sex"]
          sire_id?: string | null
          status?: Database["public"]["Enums"]["sheep_status"]
          tag_number?: string
          traits?: string | null
          updated_at?: string
          width_cm?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "sheep_dam_id_fkey"
            columns: ["dam_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sheep_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sheep_sire_id_fkey"
            columns: ["sire_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id"]
          },
        ]
      }
      sheep_health_records: {
        Row: {
          created_at: string
          deleted_at: string | null
          emergency: string | null
          farm_id: string
          id: string
          kind: string
          next_due_on: string | null
          notes: string | null
          plan_review: string | null
          recorded_on: string
          sheep_id: string
          title: string
          updated_at: string
          withdrawal_until: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          emergency?: string | null
          farm_id: string
          id?: string
          kind: string
          next_due_on?: string | null
          notes?: string | null
          plan_review?: string | null
          recorded_on?: string
          sheep_id: string
          title: string
          updated_at?: string
          withdrawal_until?: string | null
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          emergency?: string | null
          farm_id?: string
          id?: string
          kind?: string
          next_due_on?: string | null
          notes?: string | null
          plan_review?: string | null
          recorded_on?: string
          sheep_id?: string
          title?: string
          updated_at?: string
          withdrawal_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sheep_health_records_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sheep_health_records_sheep_fkey"
            columns: ["sheep_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      sheep_matings: {
        Row: {
          created_at: string
          deleted_at: string | null
          ewe_id: string
          expected_lambing_on: string
          farm_id: string
          id: string
          lambed_on: string | null
          mated_on: string
          mated_on_estimated: boolean | null
          notes: string | null
          ram_id: string | null
          status: string
          stillborn_count: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          ewe_id: string
          expected_lambing_on: string
          farm_id: string
          id?: string
          lambed_on?: string | null
          mated_on?: string
          mated_on_estimated?: boolean | null
          notes?: string | null
          ram_id?: string | null
          status?: string
          stillborn_count?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          ewe_id?: string
          expected_lambing_on?: string
          farm_id?: string
          id?: string
          lambed_on?: string | null
          mated_on?: string
          mated_on_estimated?: boolean | null
          notes?: string | null
          ram_id?: string | null
          status?: string
          stillborn_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sheep_matings_ewe_fkey"
            columns: ["ewe_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "sheep_matings_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sheep_matings_ram_fkey"
            columns: ["ram_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      sheep_prices: {
        Row: {
          created_at: string
          deleted_at: string | null
          farm_id: string
          purchase_price: number | null
          sale_id: string | null
          sale_price: number | null
          sale_terms: string | null
          sheep_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          farm_id: string
          purchase_price?: number | null
          sale_id?: string | null
          sale_price?: number | null
          sale_terms?: string | null
          sheep_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          farm_id?: string
          purchase_price?: number | null
          sale_id?: string | null
          sale_price?: number | null
          sale_terms?: string | null
          sheep_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sheep_prices_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sheep_prices_sheep_fkey"
            columns: ["sheep_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      sheep_washes: {
        Row: {
          created_at: string
          deleted_at: string | null
          done_by: string | null
          farm_id: string
          id: string
          item_id: string | null
          notes: string | null
          sheep_id: string
          updated_at: string
          washed_on: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          done_by?: string | null
          farm_id: string
          id?: string
          item_id?: string | null
          notes?: string | null
          sheep_id: string
          updated_at?: string
          washed_on?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          done_by?: string | null
          farm_id?: string
          id?: string
          item_id?: string | null
          notes?: string | null
          sheep_id?: string
          updated_at?: string
          washed_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "sheep_washes_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sheep_washes_item_fkey"
            columns: ["item_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "upkeep_items"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "sheep_washes_sheep_fkey"
            columns: ["sheep_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      sheep_weight_records: {
        Row: {
          created_at: string
          deleted_at: string | null
          farm_id: string
          id: string
          measured_on: string
          notes: string | null
          sheep_id: string
          updated_at: string
          weight_kg: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          farm_id: string
          id?: string
          measured_on?: string
          notes?: string | null
          sheep_id: string
          updated_at?: string
          weight_kg: number
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          farm_id?: string
          id?: string
          measured_on?: string
          notes?: string | null
          sheep_id?: string
          updated_at?: string
          weight_kg?: number
        }
        Relationships: [
          {
            foreignKeyName: "sheep_weight_records_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sheep_weight_records_sheep_fkey"
            columns: ["sheep_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      upkeep_item_animals: {
        Row: {
          created_at: string
          deleted_at: string | null
          farm_id: string
          id: string
          item_id: string
          sheep_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          farm_id: string
          id?: string
          item_id: string
          sheep_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          farm_id?: string
          id?: string
          item_id?: string
          sheep_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "upkeep_item_animals_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "upkeep_item_animals_item_fkey"
            columns: ["item_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "upkeep_items"
            referencedColumns: ["id", "farm_id"]
          },
          {
            foreignKeyName: "upkeep_item_animals_sheep_fkey"
            columns: ["sheep_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "sheep"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
      upkeep_items: {
        Row: {
          created_at: string
          deleted_at: string | null
          essential: boolean
          every_days: number | null
          farm_id: string
          first_due_on: string
          flock_group: string | null
          from_task_id: string | null
          id: string
          kind: string
          low_stock: number | null
          name: string
          notes: string | null
          species: string | null
          stopped_on: string | null
          unit: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          essential?: boolean
          every_days?: number | null
          farm_id: string
          first_due_on?: string
          flock_group?: string | null
          from_task_id?: string | null
          id?: string
          kind: string
          low_stock?: number | null
          name: string
          notes?: string | null
          species?: string | null
          stopped_on?: string | null
          unit?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          essential?: boolean
          every_days?: number | null
          farm_id?: string
          first_due_on?: string
          flock_group?: string | null
          from_task_id?: string | null
          id?: string
          kind?: string
          low_stock?: number | null
          name?: string
          notes?: string | null
          species?: string | null
          stopped_on?: string | null
          unit?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "upkeep_items_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
        ]
      }
      upkeep_records: {
        Row: {
          counted_after: number | null
          created_at: string
          deleted_at: string | null
          done_by: string | null
          done_on: string
          farm_id: string
          happened_at: string | null
          id: string
          item_id: string
          kind: string
          notes: string | null
          on_hand: number | null
          quantity: number | null
          updated_at: string
          urgent: boolean
        }
        ComputedFields: never
        Insert: {
          counted_after?: number | null
          created_at?: string
          deleted_at?: string | null
          done_by?: string | null
          done_on?: string
          farm_id: string
          happened_at?: string | null
          id?: string
          item_id: string
          kind: string
          notes?: string | null
          on_hand?: number | null
          quantity?: number | null
          updated_at?: string
          urgent?: boolean
        }
        Update: {
          counted_after?: number | null
          created_at?: string
          deleted_at?: string | null
          done_by?: string | null
          done_on?: string
          farm_id?: string
          happened_at?: string | null
          id?: string
          item_id?: string
          kind?: string
          notes?: string | null
          on_hand?: number | null
          quantity?: number | null
          updated_at?: string
          urgent?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "upkeep_records_farm_id_fkey"
            columns: ["farm_id"]
            isOneToOne: false
            referencedRelation: "farms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "upkeep_records_item_fkey"
            columns: ["item_id", "farm_id"]
            isOneToOne: false
            referencedRelation: "upkeep_items"
            referencedColumns: ["id", "farm_id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_farm_invite: { Args: { p_code: string }; Returns: string }
      apply_task_check: { Args: { p_check: Json }; Returns: Json }
      claim_notification_deliveries: {
        Args: { at?: string; most?: number }
        Returns: {
          app_level: number
          day: string
          delivery: number
          details: string
          expires_at: string
          farm: string
          farm_name: string
          item_key: string
          kind: string
          language: string
          money_details: boolean
          notification: string
          owed: number
          person: string
          platform: string
          priority: string
          sound: boolean
          stage: string
          today: string
          token: string
          vibration: boolean
        }[]
      }
      claim_notification_receipts: {
        Args: { at?: string; most?: number }
        Returns: {
          delivery: number
          ticket: string
        }[]
      }
      daily_reminders: {
        Args: Record<PropertyKey, never>
        Returns: {
          births: number
          care: number
          cleaning: number
          equipment: number
          farm_name: string
          feed: number
          language: string
          registration: string
          token: string
        }[]
      }
      notification_health: { Args: { at?: string }; Returns: Json }
      release_phone: { Args: { phone: string }; Returns: undefined }
      retire_push_token: {
        Args: { invalid_token: string; registration: string }
        Returns: undefined
      }
      settle_notification_deliveries: {
        Args: { at?: string; results: Json }
        Returns: undefined
      }
      settle_notification_receipts: {
        Args: { at?: string; results: Json }
        Returns: undefined
      }
      sheep_ancestors: {
        Args: { p_max_depth?: number; p_sheep: string }
        Returns: {
          child_id: string
          generation: number
          path: string
          relation: string
          sheep_id: string
        }[]
      }
    }
    Enums: {
      sheep_sex: "female" | "male"
      sheep_status: "alive" | "sold" | "dead"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      sheep_sex: ["female", "male"],
      sheep_status: ["alive", "sold", "dead"],
    },
  },
} as const
