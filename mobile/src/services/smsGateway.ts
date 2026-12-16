/**
 * SMS Gateway — RetailEX mobil uygulama üzerinden SMS gönderimi.
 * Telefon, web/masaüstü uygulamasından gelen SMS isteklerini alır ve
 * native SMS API ile gönderir.
 */
import * as SMS from 'expo-sms';
import AsyncStorage from '@react-native-async-storage/async-storage';

const GATEWAY_ENABLED_KEY = 'retailex_sms_gateway_enabled';
const GATEWAY_DEVICE_ID_KEY = 'retailex_sms_gateway_device_id';
const GATEWAY_POLL_INTERVAL_KEY = 'retailex_sms_gateway_poll_interval';
const GATEWAY_LAST_CHECK_KEY = 'retailex_sms_gateway_last_check';

export interface SmsQueueItem {
  id: string;
  recipient_phone: string;
  recipient_name?: string;
  message_text: string;
  status: 'pending' | 'sent' | 'failed';
  created_at?: string;
  error_text?: string;
}

export interface SmsGatewayConfig {
  enabled: boolean;
  deviceId: string;
  pollIntervalMs: number;
  bridgeUrl: string;
  apiToken?: string;
}

export interface SendSmsResult {
  success: boolean;
  error?: string;
}

class SmsGatewayService {
  private config: SmsGatewayConfig = {
    enabled: false,
    deviceId: '',
    pollIntervalMs: 10000,
    bridgeUrl: '',
  };
  private pollingTimer: ReturnType<typeof setInterval> | null = null;
  private isProcessing = false;
  private onStatusChange?: (status: GatewayStatus) => void;

  async init(): Promise<void> {
    const [enabled, deviceId, interval] = await Promise.all([
      AsyncStorage.getItem(GATEWAY_ENABLED_KEY),
      AsyncStorage.getItem(GATEWAY_DEVICE_ID_KEY),
      AsyncStorage.getItem(GATEWAY_POLL_INTERVAL_KEY),
    ]);
    this.config.enabled = enabled === 'true';
    this.config.deviceId = deviceId || this.generateDeviceId();
    this.config.pollIntervalMs = Number(interval) || 10000;

    if (!deviceId) {
      await AsyncStorage.setItem(GATEWAY_DEVICE_ID_KEY, this.config.deviceId);
    }
  }

  private generateDeviceId(): string {
    return `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  async isAvailable(): Promise<boolean> {
    return SMS.isAvailableAsync();
  }

  async checkPermissions(): Promise<boolean> {
    const available = await SMS.isAvailableAsync();
    return available;
  }

  getConfig(): SmsGatewayConfig {
    return { ...this.config };
  }

  async setConfig(config: Partial<SmsGatewayConfig>): Promise<void> {
    if (config.enabled !== undefined) {
      this.config.enabled = config.enabled;
      await AsyncStorage.setItem(GATEWAY_ENABLED_KEY, String(config.enabled));
    }
    if (config.pollIntervalMs !== undefined) {
      this.config.pollIntervalMs = config.pollIntervalMs;
      await AsyncStorage.setItem(GATEWAY_POLL_INTERVAL_KEY, String(config.pollIntervalMs));
    }
    if (config.bridgeUrl !== undefined) {
      this.config.bridgeUrl = config.bridgeUrl;
    }
    if (config.apiToken !== undefined) {
      this.config.apiToken = config.apiToken;
    }
  }

  async sendSms(phone: string, message: string): Promise<SendSmsResult> {
    try {
      const available = await SMS.isAvailableAsync();
      if (!available) {
        return { success: false, error: 'SMS bu cihazda desteklenmiyor' };
      }

      const { result } = await SMS.sendSMSAsync([phone], message);
      
      if (result === 'sent') {
        return { success: true };
      } else if (result === 'cancelled') {
        return { success: false, error: 'SMS iptal edildi' };
      } else {
        return { success: false, error: `SMS durumu: ${result}` };
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { success: false, error: msg };
    }
  }

  async sendSmsSilent(phone: string, message: string): Promise<SendSmsResult> {
    try {
      const available = await SMS.isAvailableAsync();
      if (!available) {
        return { success: false, error: 'SMS bu cihazda desteklenmiyor' };
      }

      const { result } = await SMS.sendSMSAsync([phone], message, {});
      
      return result === 'sent' 
        ? { success: true }
        : { success: false, error: `SMS durumu: ${result}` };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { success: false, error: msg };
    }
  }

  async fetchPendingQueue(): Promise<SmsQueueItem[]> {
    if (!this.config.bridgeUrl) return [];

    try {
      const url = `${this.config.bridgeUrl}/api/sms-gateway/pending?device_id=${encodeURIComponent(this.config.deviceId)}`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.config.apiToken) {
        headers['Authorization'] = `Bearer ${this.config.apiToken}`;
      }

      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        console.warn('[SmsGateway] Kuyruk alınamadı:', response.status);
        return [];
      }

      const data = await response.json();
      return Array.isArray(data.items) ? data.items : [];
    } catch (error) {
      console.warn('[SmsGateway] Kuyruk hatası:', error);
      return [];
    }
  }

  async markAsSent(id: string): Promise<void> {
    if (!this.config.bridgeUrl) return;

    try {
      const url = `${this.config.bridgeUrl}/api/sms-gateway/mark-sent`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.config.apiToken) {
        headers['Authorization'] = `Bearer ${this.config.apiToken}`;
      }

      await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ id, device_id: this.config.deviceId }),
        signal: AbortSignal.timeout(10000),
      });
    } catch (error) {
      console.warn('[SmsGateway] markAsSent hatası:', error);
    }
  }

  async markAsFailed(id: string, errorText: string): Promise<void> {
    if (!this.config.bridgeUrl) return;

    try {
      const url = `${this.config.bridgeUrl}/api/sms-gateway/mark-failed`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.config.apiToken) {
        headers['Authorization'] = `Bearer ${this.config.apiToken}`;
      }

      await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ id, device_id: this.config.deviceId, error_text: errorText }),
        signal: AbortSignal.timeout(10000),
      });
    } catch (error) {
      console.warn('[SmsGateway] markAsFailed hatası:', error);
    }
  }

  async processQueue(): Promise<{ sent: number; failed: number }> {
    if (this.isProcessing || !this.config.enabled) {
      return { sent: 0, failed: 0 };
    }

    this.isProcessing = true;
    let sent = 0;
    let failed = 0;

    try {
      const queue = await this.fetchPendingQueue();
      
      for (const item of queue) {
        const result = await this.sendSms(item.recipient_phone, item.message_text);
        
        if (result.success) {
          await this.markAsSent(item.id);
          sent++;
        } else {
          await this.markAsFailed(item.id, result.error || 'Bilinmeyen hata');
          failed++;
        }

        await new Promise(r => setTimeout(r, 2000));
      }

      await AsyncStorage.setItem(GATEWAY_LAST_CHECK_KEY, new Date().toISOString());
    } catch (error) {
      console.error('[SmsGateway] processQueue hatası:', error);
    } finally {
      this.isProcessing = false;
    }

    return { sent, failed };
  }

  startPolling(onStatusChange?: (status: GatewayStatus) => void): void {
    this.onStatusChange = onStatusChange;
    
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
    }

    if (!this.config.enabled) {
      this.onStatusChange?.({ running: false, lastCheck: null, pendingCount: 0 });
      return;
    }

    this.onStatusChange?.({ running: true, lastCheck: new Date().toISOString(), pendingCount: 0 });

    this.pollingTimer = setInterval(async () => {
      const result = await this.processQueue();
      const lastCheck = await AsyncStorage.getItem(GATEWAY_LAST_CHECK_KEY);
      this.onStatusChange?.({
        running: true,
        lastCheck,
        pendingCount: 0,
        lastResult: result,
      });
    }, this.config.pollIntervalMs);

    this.processQueue();
  }

  stopPolling(): void {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }
    this.onStatusChange?.({ running: false, lastCheck: null, pendingCount: 0 });
  }

  isPolling(): boolean {
    return this.pollingTimer !== null;
  }

  async registerDevice(): Promise<{ success: boolean; error?: string }> {
    if (!this.config.bridgeUrl) {
      return { success: false, error: 'Bridge URL ayarlanmamış' };
    }

    try {
      const url = `${this.config.bridgeUrl}/api/sms-gateway/register`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.config.apiToken) {
        headers['Authorization'] = `Bearer ${this.config.apiToken}`;
      }

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          device_id: this.config.deviceId,
          device_name: 'RetailEX Mobile',
          platform: 'android',
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        return { success: false, error: `HTTP ${response.status}` };
      }

      return { success: true };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { success: false, error: msg };
    }
  }
}

export interface GatewayStatus {
  running: boolean;
  lastCheck: string | null;
  pendingCount: number;
  lastResult?: { sent: number; failed: number };
}

export const smsGateway = new SmsGatewayService();
