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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      app_settings: {
        Row: {
          address: string | null
          app_pin_hash: string | null
          created_at: string
          currency: string
          currency_code: string | null
          invoice_footer: string | null
          language: string
          lock_timeout_minutes: number
          phone: string | null
          pin_for_delete: boolean
          pricing_mode: string
          rep_name: string | null
          rep_phone: string | null
          store_name: string
          user_id: string
          whatsapp_country_code: string
        }
        Insert: {
          address?: string | null
          app_pin_hash?: string | null
          created_at?: string
          currency?: string
          currency_code?: string | null
          invoice_footer?: string | null
          language?: string
          lock_timeout_minutes?: number
          phone?: string | null
          pin_for_delete?: boolean
          pricing_mode?: string
          rep_name?: string | null
          rep_phone?: string | null
          store_name?: string
          user_id?: string
          whatsapp_country_code?: string
        }
        Update: {
          address?: string | null
          app_pin_hash?: string | null
          created_at?: string
          currency?: string
          currency_code?: string | null
          invoice_footer?: string | null
          language?: string
          lock_timeout_minutes?: number
          phone?: string | null
          pin_for_delete?: boolean
          pricing_mode?: string
          rep_name?: string | null
          rep_phone?: string | null
          store_name?: string
          user_id?: string
          whatsapp_country_code?: string
        }
        Relationships: []
      }
      customers: {
        Row: {
          address: string | null
          created_at: string
          id: string
          name: string
          opening_balance: number
          phone: string | null
          user_id: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          id?: string
          name: string
          opening_balance?: number
          phone?: string | null
          user_id?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          id?: string
          name?: string
          opening_balance?: number
          phone?: string | null
          user_id?: string
        }
        Relationships: []
      }
      expenses: {
        Row: {
          amount: number
          category: string
          created_at: string
          description: string
          id: string
          user_id: string
        }
        Insert: {
          amount?: number
          category?: string
          created_at?: string
          description: string
          id?: string
          user_id?: string
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string
          description?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      invoice_items: {
        Row: {
          created_at: string
          id: string
          invoice_id: string
          price: number
          product_id: string | null
          product_name: string
          qty: number
          total: number
          unit: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          invoice_id: string
          price?: number
          product_id?: string | null
          product_name: string
          qty?: number
          total?: number
          unit?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          invoice_id?: string
          price?: number
          product_id?: string | null
          product_name?: string
          qty?: number
          total?: number
          unit?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          created_at: string
          discount: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
        }
        Insert: {
          created_at?: string
          discount?: number
          id?: string
          invoice_type: string
          notes?: string | null
          number?: string | null
          paid_amount?: number
          party_id?: string | null
          party_name?: string | null
          party_phone?: string | null
          stock_applied?: boolean
          subtotal?: number
          total?: number
          user_id?: string
        }
        Update: {
          created_at?: string
          discount?: number
          id?: string
          invoice_type?: string
          notes?: string | null
          number?: string | null
          paid_amount?: number
          party_id?: string | null
          party_name?: string | null
          party_phone?: string | null
          stock_applied?: boolean
          subtotal?: number
          total?: number
          user_id?: string
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount: number
          created_at: string
          id: string
          method: string | null
          notes: string | null
          party_id: string | null
          party_name: string | null
          party_type: string
          reference: string | null
          user_id: string
        }
        Insert: {
          amount?: number
          created_at?: string
          id?: string
          method?: string | null
          notes?: string | null
          party_id?: string | null
          party_name?: string | null
          party_type: string
          reference?: string | null
          user_id?: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          method?: string | null
          notes?: string | null
          party_id?: string | null
          party_name?: string | null
          party_type?: string
          reference?: string | null
          user_id?: string
        }
        Relationships: []
      }
      products: {
        Row: {
          code: string | null
          cost_price: number
          created_at: string
          id: string
          min_qty: number
          name: string
          qty: number
          sale_price: number
          unit: string
          user_id: string
        }
        Insert: {
          code?: string | null
          cost_price?: number
          created_at?: string
          id?: string
          min_qty?: number
          name: string
          qty?: number
          sale_price?: number
          unit?: string
          user_id?: string
        }
        Update: {
          code?: string | null
          cost_price?: number
          created_at?: string
          id?: string
          min_qty?: number
          name?: string
          qty?: number
          sale_price?: number
          unit?: string
          user_id?: string
        }
        Relationships: []
      }
      suppliers: {
        Row: {
          address: string | null
          created_at: string
          id: string
          name: string
          opening_balance: number
          phone: string | null
          user_id: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          id?: string
          name: string
          opening_balance?: number
          phone?: string | null
          user_id?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          id?: string
          name?: string
          opening_balance?: number
          phone?: string | null
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      delete_invoice: { Args: { p_id: string }; Returns: undefined }
      invoice_stock_sign: { Args: { p_type: string }; Returns: number }
      restore_backup: { Args: { p_data: Json }; Returns: number }
      save_invoice: {
        Args: { p_invoice: Json; p_items: Json }
        Returns: {
          created_at: string
          discount: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "invoices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_invoice: {
        Args: { p_id: string; p_invoice: Json; p_items: Json }
        Returns: {
          created_at: string
          discount: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "invoices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
