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
      activation_requests: {
        Row: {
          company_id: string | null
          company_name: string
          created_at: string
          device_fingerprint: string
          handled_at: string | null
          handled_by: string | null
          id: string
          note: string | null
          phone: string
          request_code: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          company_name?: string
          created_at?: string
          device_fingerprint?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          note?: string | null
          phone?: string
          request_code?: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          company_id?: string | null
          company_name?: string
          created_at?: string
          device_fingerprint?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          note?: string | null
          phone?: string
          request_code?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activation_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      activity_log: {
        Row: {
          action: string
          actor: string
          company_id: string
          created_at: string
          entity: string
          entity_label: string | null
          id: number
          note: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string
          company_id?: string
          created_at?: string
          entity: string
          entity_label?: string | null
          id?: never
          note?: string | null
        }
        Update: {
          action?: string
          actor?: string
          company_id?: string
          created_at?: string
          entity?: string
          entity_label?: string | null
          id?: never
          note?: string | null
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          address: string | null
          app_pin_hash: string | null
          created_at: string
          currency: string
          currency_code: string | null
          invoice_counter: number
          invoice_footer: string | null
          language: string
          lock_timeout_minutes: number
          logo_path: string | null
          phone: string | null
          pin_for_delete: boolean
          pricing_mode: string
          rep_name: string | null
          rep_phone: string | null
          store_name: string
          user_id: string
          whatsapp_country_code: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          app_pin_hash?: string | null
          created_at?: string
          currency?: string
          currency_code?: string | null
          invoice_counter?: number
          invoice_footer?: string | null
          language?: string
          lock_timeout_minutes?: number
          logo_path?: string | null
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
          invoice_counter?: number
          invoice_footer?: string | null
          language?: string
          lock_timeout_minutes?: number
          logo_path?: string | null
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
      cheques: {
        Row: {
          amount: number
          bank: string | null
          cheque_number: string | null
          collected_at: string | null
          company_id: string
          created_at: string
          created_by: string
          customer_id: string | null
          customer_name: string | null
          due_date: string
          id: string
          notes: string | null
          payment_id: string | null
          returned_at: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          bank?: string | null
          cheque_number?: string | null
          collected_at?: string | null
          company_id?: string
          created_at?: string
          created_by?: string
          customer_id?: string | null
          customer_name?: string | null
          due_date: string
          id?: string
          notes?: string | null
          payment_id?: string | null
          returned_at?: string | null
          status?: string
          user_id?: string
        }
        Update: {
          amount?: number
          bank?: string | null
          cheque_number?: string | null
          collected_at?: string | null
          company_id?: string
          created_at?: string
          created_by?: string
          customer_id?: string | null
          customer_name?: string | null
          due_date?: string
          id?: string
          notes?: string | null
          payment_id?: string | null
          returned_at?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cheques_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      companies: {
        Row: {
          created_at: string
          data_epoch: string
          id: string
          invoice_counter: number
          logo_path: string | null
          name: string
          notify_discount_pct: number
          notify_invoice_over: number
          order_counter: number
          owner_id: string
          public_order_show_prices: boolean
          public_order_token: string
          quote_counter: number
          show_install_stats: boolean
          timezone: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          data_epoch?: string
          id?: string
          invoice_counter?: number
          logo_path?: string | null
          name?: string
          notify_discount_pct?: number
          notify_invoice_over?: number
          order_counter?: number
          owner_id: string
          public_order_show_prices?: boolean
          public_order_token?: string
          quote_counter?: number
          show_install_stats?: boolean
          timezone?: string
        }
        Update: {
          created_at?: string
          data_epoch?: string
          id?: string
          invoice_counter?: number
          logo_path?: string | null
          name?: string
          notify_discount_pct?: number
          notify_invoice_over?: number
          order_counter?: number
          owner_id?: string
          public_order_show_prices?: boolean
          public_order_token?: string
          quote_counter?: number
          show_install_stats?: boolean
          timezone?: string
        }
        Relationships: []
      }
      company_join_codes: {
        Row: {
          company_id: string
          manager_code: string
          rep_code: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          manager_code?: string
          rep_code?: string
        }
        Update: {
          company_id?: string
          manager_code?: string
          rep_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_join_codes_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_members: {
        Row: {
          company_id: string
          created_at: string
          display_name: string | null
          rep_code: string | null
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          display_name?: string | null
          rep_code?: string | null
          role: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          display_name?: string | null
          rep_code?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_members_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_visits: {
        Row: {
          company_id: string
          created_by: string
          customer_id: string | null
          customer_name: string
          id: string
          note: string | null
          user_id: string
          visited_at: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_by?: string
          customer_id?: string | null
          customer_name: string
          id?: string
          note?: string | null
          user_id?: string
          visited_at?: string
        }
        Update: {
          company_id?: string
          created_by?: string
          customer_id?: string | null
          customer_name?: string
          id?: string
          note?: string | null
          user_id?: string
          visited_at?: string
        }
        Relationships: []
      }
      customers: {
        Row: {
          address: string | null
          code: string | null
          company_id: string | null
          created_at: string
          created_by: string | null
          credit_limit: number
          id: string
          name: string
          opening_balance: number
          phone: string | null
          price_list_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          code?: string | null
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          credit_limit?: number
          id?: string
          name: string
          opening_balance?: number
          phone?: string | null
          price_list_id?: string | null
          user_id?: string
        }
        Update: {
          address?: string | null
          code?: string | null
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          credit_limit?: number
          id?: string
          name?: string
          opening_balance?: number
          phone?: string | null
          price_list_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customers_price_list_id_fkey"
            columns: ["price_list_id"]
            isOneToOne: false
            referencedRelation: "price_lists"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          amount: number
          category: string
          company_id: string | null
          created_at: string
          created_by: string | null
          description: string
          id: string
          receipt_path: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          category?: string
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          description: string
          id?: string
          receipt_path?: string | null
          user_id?: string
        }
        Update: {
          amount?: number
          category?: string
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string
          id?: string
          receipt_path?: string | null
          user_id?: string
        }
        Relationships: []
      }
      import_staging: {
        Row: {
          batch_id: string
          company_id: string
          created_at: string
          payload: NonNullable<Json>
          seq: number
          target: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          batch_id: string
          company_id: string
          created_at?: string
          payload: NonNullable<Json>
          seq: number
          target: string
          user_id?: string
        }
        Update: {
          batch_id?: string
          company_id?: string
          created_at?: string
          payload?: NonNullable<Json>
          seq?: number
          target?: string
          user_id?: string
        }
        Relationships: []
      }
      install_pings: {
        Row: {
          app_version: string
          company_id: string
          created_at: string
          device_id: string
          id: string
          last_seen_at: string
          platform: string | null
        }
        ComputedFields: never
        Insert: {
          app_version?: string
          company_id?: string
          created_at?: string
          device_id: string
          id?: string
          last_seen_at?: string
          platform?: string | null
        }
        Update: {
          app_version?: string
          company_id?: string
          created_at?: string
          device_id?: string
          id?: string
          last_seen_at?: string
          platform?: string | null
        }
        Relationships: []
      }
      invoice_items: {
        Row: {
          company_id: string | null
          created_at: string
          created_by: string | null
          discount: number
          id: string
          invoice_id: string
          price: number
          product_id: string | null
          product_name: string
          promo_discount: number
          promo_id: string | null
          promo_kind: string | null
          promo_name: string | null
          qty: number
          total: number
          unit: string
          unit_cost: number | null
          unit_factor: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          discount?: number
          id?: string
          invoice_id: string
          price?: number
          product_id?: string | null
          product_name: string
          promo_discount?: number
          promo_id?: string | null
          promo_kind?: string | null
          promo_name?: string | null
          qty?: number
          total?: number
          unit?: string
          unit_cost?: number | null
          unit_factor?: number
          user_id?: string
        }
        Update: {
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          discount?: number
          id?: string
          invoice_id?: string
          price?: number
          product_id?: string | null
          product_name?: string
          promo_discount?: number
          promo_id?: string | null
          promo_kind?: string | null
          promo_name?: string | null
          qty?: number
          total?: number
          unit?: string
          unit_cost?: number | null
          unit_factor?: number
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
      invoice_saves: {
        Row: {
          client_id: string
          company_id: string
          created_at: string
          created_by: string | null
          invoice_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          company_id: string
          created_at?: string
          created_by?: string | null
          invoice_id?: string | null
        }
        Update: {
          client_id?: string
          company_id?: string
          created_at?: string
          created_by?: string | null
          invoice_id?: string | null
        }
        Relationships: []
      }
      invoices: {
        Row: {
          company_id: string | null
          created_at: string
          created_by: string | null
          discount: number
          extra_charges: NonNullable<Json>
          extra_total: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          paid_parts: Json | null
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          ref_invoice_id: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
          warehouse_id: string | null
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          discount?: number
          extra_charges?: NonNullable<Json>
          extra_total?: number
          id?: string
          invoice_type: string
          notes?: string | null
          number?: string | null
          paid_amount?: number
          paid_parts?: Json | null
          party_id?: string | null
          party_name?: string | null
          party_phone?: string | null
          ref_invoice_id?: string | null
          stock_applied?: boolean
          subtotal?: number
          total?: number
          user_id?: string
          warehouse_id?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          discount?: number
          extra_charges?: NonNullable<Json>
          extra_total?: number
          id?: string
          invoice_type?: string
          notes?: string | null
          number?: string | null
          paid_amount?: number
          paid_parts?: Json | null
          party_id?: string | null
          party_name?: string | null
          party_phone?: string | null
          ref_invoice_id?: string | null
          stock_applied?: boolean
          subtotal?: number
          total?: number
          user_id?: string
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_ref_invoice_id_fkey"
            columns: ["ref_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      member_targets: {
        Row: {
          commission_pct: number
          company_id: string
          month: string
          salary: number
          target: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          commission_pct?: number
          company_id: string
          month: string
          salary?: number
          target?: number
          user_id: string
        }
        Update: {
          commission_pct?: number
          company_id?: string
          month?: string
          salary?: number
          target?: number
          user_id?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          actor: string | null
          company_id: string
          created_at: string
          entity_id: string | null
          id: number
          kind: string
          message: string
          read_by: string[]
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          company_id?: string
          created_at?: string
          entity_id?: string | null
          id?: never
          kind: string
          message: string
          read_by?: string[]
        }
        Update: {
          actor?: string | null
          company_id?: string
          created_at?: string
          entity_id?: string | null
          id?: never
          kind?: string
          message?: string
          read_by?: string[]
        }
        Relationships: []
      }
      orders: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          customer_id: string | null
          customer_name: string | null
          customer_phone: string | null
          delivery_date: string | null
          id: string
          invoice_id: string | null
          items: NonNullable<Json>
          notes: string | null
          number: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_at?: string
          created_by?: string
          customer_id?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          delivery_date?: string | null
          id?: string
          invoice_id?: string | null
          items?: NonNullable<Json>
          notes?: string | null
          number?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          customer_id?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          delivery_date?: string | null
          id?: string
          invoice_id?: string | null
          items?: NonNullable<Json>
          notes?: string | null
          number?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount: number
          company_id: string | null
          created_at: string
          created_by: string | null
          group_id: string | null
          id: string
          method: string | null
          notes: string | null
          party_id: string | null
          party_name: string | null
          party_type: string
          reference: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          group_id?: string | null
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
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          group_id?: string | null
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
      platform_admins: {
        Row: {
          created_at: string
          note: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          note?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          note?: string | null
          user_id?: string
        }
        Relationships: []
      }
      price_list_prices: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          id: string
          list_id: string
          price: number
          product_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          list_id: string
          price: number
          product_id: string
          user_id?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          list_id?: string
          price?: number
          product_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "price_list_prices_list_id_fkey"
            columns: ["list_id"]
            isOneToOne: false
            referencedRelation: "price_lists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "price_list_prices_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      price_lists: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          id: string
          is_default: boolean
          name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          is_default?: boolean
          name: string
          user_id?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          is_default?: boolean
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      product_categories: {
        Row: {
          company_id: string
          created_at: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_categories_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      product_stock: {
        Row: {
          product_id: string
          qty: number
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          product_id: string
          qty?: number
          warehouse_id: string
        }
        Update: {
          product_id?: string
          qty?: number
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_stock_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_stock_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          category_id: string | null
          code: string | null
          company_id: string | null
          cost_price: number
          created_at: string
          created_by: string | null
          id: string
          min_qty: number
          name: string
          qty: number
          sale_price: number
          stopped_at: string | null
          unit: string
          unit2_factor: number | null
          unit2_name: string | null
          unit2_price: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category_id?: string | null
          code?: string | null
          company_id?: string | null
          cost_price?: number
          created_at?: string
          created_by?: string | null
          id?: string
          min_qty?: number
          name: string
          qty?: number
          sale_price?: number
          stopped_at?: string | null
          unit?: string
          unit2_factor?: number | null
          unit2_name?: string | null
          unit2_price?: number | null
          user_id?: string
        }
        Update: {
          category_id?: string | null
          code?: string | null
          company_id?: string | null
          cost_price?: number
          created_at?: string
          created_by?: string | null
          id?: string
          min_qty?: number
          name?: string
          qty?: number
          sale_price?: number
          stopped_at?: string | null
          unit?: string
          unit2_factor?: number | null
          unit2_name?: string | null
          unit2_price?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      promotions: {
        Row: {
          active: boolean
          company_id: string
          created_at: string
          created_by: string | null
          ends_on: string | null
          id: string
          kind: string
          min_qty: number
          name: string
          product_id: string
          starts_on: string | null
          value: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          company_id: string
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          id?: string
          kind: string
          min_qty: number
          name?: string
          product_id: string
          starts_on?: string | null
          value: number
        }
        Update: {
          active?: boolean
          company_id?: string
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          id?: string
          kind?: string
          min_qty?: number
          name?: string
          product_id?: string
          starts_on?: string | null
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "promotions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      quotations: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          discount: number
          extra_charges: NonNullable<Json>
          id: string
          invoice_id: string | null
          items: NonNullable<Json>
          notes: string | null
          number: string | null
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          total: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_at?: string
          created_by?: string
          discount?: number
          extra_charges?: NonNullable<Json>
          id?: string
          invoice_id?: string | null
          items?: NonNullable<Json>
          notes?: string | null
          number?: string | null
          party_id?: string | null
          party_name?: string | null
          party_phone?: string | null
          total?: number
          user_id?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          discount?: number
          extra_charges?: NonNullable<Json>
          id?: string
          invoice_id?: string | null
          items?: NonNullable<Json>
          notes?: string | null
          number?: string | null
          party_id?: string | null
          party_name?: string | null
          party_phone?: string | null
          total?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quotations_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      rep_advances: {
        Row: {
          amount: number
          company_id: string
          created_at: string
          created_by: string
          id: string
          kind: string
          member_id: string
          note: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          kind: string
          member_id: string
          note?: string | null
          user_id?: string
        }
        Update: {
          amount?: number
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          kind?: string
          member_id?: string
          note?: string | null
          user_id?: string
        }
        Relationships: []
      }
      stock_transfers: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          from_warehouse: string
          id: string
          product_id: string
          product_name: string | null
          qty: number
          to_warehouse: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_at?: string
          created_by?: string
          from_warehouse: string
          id?: string
          product_id: string
          product_name?: string | null
          qty: number
          to_warehouse: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          from_warehouse?: string
          id?: string
          product_id?: string
          product_name?: string | null
          qty?: number
          to_warehouse?: string
        }
        Relationships: []
      }
      suppliers: {
        Row: {
          address: string | null
          code: string | null
          company_id: string | null
          created_at: string
          created_by: string | null
          id: string
          name: string
          opening_balance: number
          phone: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          code?: string | null
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          opening_balance?: number
          phone?: string | null
          user_id?: string
        }
        Update: {
          address?: string | null
          code?: string | null
          company_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          opening_balance?: number
          phone?: string | null
          user_id?: string
        }
        Relationships: []
      }
      wanted_items: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          customer_id: string | null
          customer_name: string | null
          id: string
          note: string | null
          order_id: string | null
          product_id: string | null
          product_name: string
          qty: number
          status: string
          unit: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_at?: string
          created_by?: string
          customer_id?: string | null
          customer_name?: string | null
          id?: string
          note?: string | null
          order_id?: string | null
          product_id?: string | null
          product_name: string
          qty?: number
          status?: string
          unit?: string | null
          user_id?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          customer_id?: string | null
          customer_name?: string | null
          id?: string
          note?: string | null
          order_id?: string | null
          product_id?: string | null
          product_name?: string
          qty?: number
          status?: string
          unit?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wanted_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouses: {
        Row: {
          company_id: string
          created_at: string
          id: string
          kind: string
          member_id: string | null
          name: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string
          created_at?: string
          id?: string
          kind?: string
          member_id?: string | null
          name: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          kind?: string
          member_id?: string | null
          name?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _apply_stock: {
        Args: { p_delta: number; p_product: string; p_warehouse: string }
        Returns: undefined
      }
      _check_return_limits: { Args: { p_inv: string }; Returns: undefined }
      _clean_extras: { Args: { p: Json }; Returns: Json }
      _ensure_main_warehouse: { Args: { cid: string }; Returns: string }
      _name_key: { Args: { t: string }; Returns: string }
      _next_invoice_seq: { Args: { cid: string }; Returns: number }
      _next_order_seq: { Args: { p_company: string }; Returns: number }
      _next_quote_seq: { Args: { p_company: string }; Returns: number }
      _reverse_invoice_stock: { Args: { p_inv: string }; Returns: undefined }
      _session_uid: { Args: Record<PropertyKey, never>; Returns: string }
      _storage_folder_ok: {
        Args: { p_admin_only: boolean; p_folder: string }
        Returns: boolean
      }
      _write_invoice_items:
        | {
            Args: { p_inv: string; p_items: Json; p_type: string }
            Returns: number
          }
        | {
            Args: {
              p_inv: string
              p_items: Json
              p_type: string
              p_warehouse?: string
            }
            Returns: number
          }
      bump_data_epoch: { Args: Record<PropertyKey, never>; Returns: undefined }
      commit_legacy_chunk: {
        Args: { p_batch: string; p_seq: number; p_target: string }
        Returns: Json
      }
      commit_legacy_finalize: { Args: { p_batch: string }; Returns: Json }
      company_tz: { Args: Record<PropertyKey, never>; Returns: string }
      customer_credit_status: { Args: { p_customer: string }; Returns: Json }
      data_epoch: { Args: Record<PropertyKey, never>; Returns: string }
      delete_invoice: { Args: { p_id: string }; Returns: undefined }
      flag_return_excess: { Args: { p_id: string }; Returns: Json }
      delete_my_account: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      delete_my_data: { Args: Record<PropertyKey, never>; Returns: Json }
      delete_my_data_check: {
        Args: Record<PropertyKey, never>
        Returns: {
          item: string
          value: string
        }[]
      }
      discard_legacy_import: { Args: { p_batch: string }; Returns: number }
      ensure_default_price_list: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      ensure_join_codes: {
        Args: Record<PropertyKey, never>
        Returns: {
          manager_code: string
          rep_code: string
        }[]
      }
      fill_missing_line_costs: { Args: { p_company?: string }; Returns: number }
      fill_missing_line_costs_batch: {
        Args: { p_limit?: number }
        Returns: Json
      }
      fill_missing_line_costs_pass: {
        Args: { p_do_last?: boolean; p_limit?: number }
        Returns: Json
      }
      has_column: { Args: { p_col: string; p_table: string }; Returns: boolean }
      home_summary: { Args: Record<PropertyKey, never>; Returns: Json }
      import_master_data: {
        Args: { p_kind: string; p_rows: Json }
        Returns: Json
      }
      import_norm: { Args: { p: string }; Returns: string }
      import_num: { Args: { p_key: string; p_row: Json }; Returns: number }
      import_phone_key: { Args: { p: string }; Returns: string }
      invoice_stock_sign: { Args: { p_type: string }; Returns: number }
      is_company_admin: { Args: { cid: string }; Returns: boolean }
      is_platform_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      join_company: { Args: { p_code: string }; Returns: string }
      legacy_commit_by_hand: {
        Args: { p_seq_from?: number; p_seq_to?: number; p_step?: string }
        Returns: Json
      }
      member_cash: {
        Args: { p_day?: string }
        Returns: {
          cash_sales: number
          collected: number
          handed: number
          member_id: string
          spent: number
        }[]
      }
      my_company_id: { Args: Record<PropertyKey, never>; Returns: string }
      my_role: { Args: Record<PropertyKey, never>; Returns: string }
      new_request_code: { Args: Record<PropertyKey, never>; Returns: string }
      party_aging: {
        Args: Record<PropertyKey, never>
        Returns: {
          credit: number
          d0_30: number
          d31_60: number
          d61_90: number
          oldest_days: number
          over90: number
          owed: number
          party_id: string
          party_type: string
        }[]
      }
      party_balances: {
        Args: Record<PropertyKey, never>
        Returns: {
          balance: number
          party_id: string
          party_type: string
        }[]
      }
      party_balances_full: {
        Args: Record<PropertyKey, never>
        Returns: {
          balance: number
          party_id: string
          party_type: string
        }[]
      }
      public_order_catalog: { Args: { p_token: string }; Returns: Json }
      public_submit_order: {
        Args: {
          p_items: Json
          p_name: string
          p_note: string
          p_phone: string
          p_token: string
        }
        Returns: Json
      }
      reconcile_product_stock: { Args: { p_company?: string }; Returns: number }
      regenerate_join_codes: {
        Args: Record<PropertyKey, never>
        Returns: {
          manager_code: string
          rep_code: string
        }[]
      }
      restore_backup: { Args: { p_data: Json }; Returns: number }
      restore_backup_preview: { Args: { p_data: Json }; Returns: Json }
      restore_backup_v2: { Args: { p_data: Json }; Returns: Json }
      restore_extra: { Args: { p_data: Json }; Returns: number }
      save_invoice: {
        Args: { p_invoice: Json; p_items: Json }
        Returns: {
          company_id: string | null
          created_at: string
          created_by: string | null
          discount: number
          extra_charges: NonNullable<Json>
          extra_total: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          paid_parts: Json | null
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          ref_invoice_id: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
          warehouse_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "invoices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_invoice_once: {
        Args: {
          p_client_id: string
          p_invoice: Json
          p_items: Json
          p_payment?: Json
        }
        Returns: {
          company_id: string | null
          created_at: string
          created_by: string | null
          discount: number
          extra_charges: NonNullable<Json>
          extra_total: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          paid_parts: Json | null
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          ref_invoice_id: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
          warehouse_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "invoices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_invoice_kind: {
        Args: { p_id: string; p_kind: string }
        Returns: {
          company_id: string | null
          created_at: string
          created_by: string | null
          discount: number
          extra_charges: NonNullable<Json>
          extra_total: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          paid_parts: Json | null
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          ref_invoice_id: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
          warehouse_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "invoices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      stock_drift: {
        Args: { p_company?: string }
        Returns: {
          company_id: string
          diff: number
          in_warehouses: number
          name: string
          product_id: string
          qty: number
        }[]
      }
      transfer_ownership: { Args: { p_user: string }; Returns: undefined }
      transfer_stock: {
        Args: { p_from: string; p_product: string; p_qty: number; p_to: string }
        Returns: undefined
      }
      update_invoice: {
        Args: { p_id: string; p_invoice: Json; p_items: Json }
        Returns: {
          company_id: string | null
          created_at: string
          created_by: string | null
          discount: number
          extra_charges: NonNullable<Json>
          extra_total: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          paid_parts: Json | null
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          ref_invoice_id: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
          warehouse_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "invoices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_invoice_v2: {
        Args: { p_id: string; p_invoice: Json; p_items: Json; p_expected: string | null }
        Returns: {
          company_id: string | null
          created_at: string
          created_by: string | null
          discount: number
          extra_charges: NonNullable<Json>
          extra_total: number
          id: string
          invoice_type: string
          notes: string | null
          number: string | null
          paid_amount: number
          paid_parts: Json | null
          party_id: string | null
          party_name: string | null
          party_phone: string | null
          ref_invoice_id: string | null
          stock_applied: boolean
          subtotal: number
          total: number
          user_id: string
          warehouse_id: string | null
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
