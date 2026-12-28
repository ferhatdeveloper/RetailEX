
import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../../../contexts/LanguageContext';
import {
    CheckCircle2, Clock,
    Activity, TrendingUp, Wallet,
} from 'lucide-react';
import { useBeautyStore } from '../store/useBeautyStore';
import { formatMoneyAmount } from '../../../utils/formatMoney';
import { beautyAppointmentDateKey, formatLocalYmd } from '../../../utils/dateLocal';
import { computeClinicDayKpis } from '../../../utils/clinicDashboardStats';
import { beautyService } from '../../../services/beautyService';
import { fetchClinicDashboardWidgetAppointments, clinicDashboardFirstPaintBounds } from './clinicDashboardFetch';
import { beautySalePocketCollected, beautySaleRemainingCari, extraCustomerCollectionsNotOnSales } from '../../../utils/saleCollectedAmounts';
import { fetchKasaIslemleri } from '../../../services/api/kasa';
import type { BeautySale } from '../../../types/beauty';
import { clinicDashboardTahsilatTotal } from '../../../utils/clinicDashboardKasaGiris';
import { cancelledUnclosedReservationBox, clinicPanelTahsilat } from '../../../utils/cancelledReservationBox';
import { useClinicShellV2 } from '../clinicShellV2';
import { ClinicDashboardV2 } from './ClinicDashboardV2';
import { ClinicDashboardHero } from './ClinicDashboardHero';
import { ClinicDashboardV2Board } from './ClinicDashboardV2Board';
import { ClinicDashboardKpiCard } from './ClinicDashboardKpiCard';
import '../ClinicStyles.css';

// ─── Design tokens (flat) ────────────────────────────────────────────────────
const T = {
    bg: '#f7f6fb',
};

// ─── Component ───────────────────────────────────────────────────────────────
export function ClinicDashboard() {
    const { tm } = useLanguage();
    const shellV2 = useClinicShellV2();
    const {
        appointments, specialists,
        loadAppointments, loadServices, loadSpecialists, loadDevices, loadCustomers,
    } = useBeautyStore();
    const [todaySales, setTodaySales] = useState<BeautySale[]>([]);
    const [todayExtraCash, setTodayExtraCash] = useState(0);
    /**
     * Bug 12.10.2026 — TAHSİLAT KPI'sı bugün KASA_GIRIS toplamından da
     * besleniyor. `mainSales.total` formülü `total_gross=0` olan satışlarda
     * 0 dönüyordu; gerçek ödeme cash_lines'a `KASA_GIRIS` olarak yazıldı
     * (örn. 45.000 + 40.000 = 85.000). State, `stats.revenue` useMemo'sunun
     * `clinicDashboardTahsilatTotal`'a geçeceği filtrelenmiş cash_lines
     * listesini tutar; iptal edilen fişlerin CH_TAHSILAT satırları Hariç
     * tutulmuş hâlde.
     */
    const [todayCashLines, setTodayCashLines] = useState<
        Parameters<typeof clinicDashboardTahsilatTotal>[0]['cashLines']
    >([]);
    /**
     * Bug ekleme (12.10.2026): REZERVASYON KPI'sı bugün 4 rezervasyon
     * avansı (toplam 50.000 IQD) olmasına rağmen 0 gösteriyordu. Bunun
     * nedeni KPI'nın yalnızca `beauty_sales` tablosundaki deposit fişlerinden
     * (`is_deposit` / `parent_sale_id` / notes-tag) hesaplanması; oysa
     * POS'tan alınan rezervasyon avansları `avansService.recordAdvance`
     * akışıyla `rex_<firmNr>_<periodNr>_cari_avans` tablosuna (migration
     * 194) yazılır — `beauty_sales`'a değil.
     *
     * Bu state bugünkü açık avansları (`status = 'open'`) tutar/sayı
     * olarak tutar; `stats.reservation` iki kaynağın toplamıdır:
     *   reservation = Σ sales.deposit_total + Σ cari_avans.today
     */
    const [todayAvansRows, setTodayAvansRows] = useState<Array<{
        id: string;
        amount: number;
        status: string;
        notes: string | null;
        created_at: string;
        applied_sale_id: string | null;
    }>>([]);

    const todayStr = formatLocalYmd(new Date());

    useEffect(() => {
        loadAppointments(todayStr);
        loadServices();
        loadSpecialists();
        void loadDevices();
        void loadCustomers({ includeAppointmentStats: false }).catch(() => {});
        void Promise.all([
            beautyService.getSalesWithItemsForLocalCalendarDay(todayStr).catch(() => [] as BeautySale[]),
            fetchKasaIslemleri({
                baslangic_tarihi: todayStr,
                bitis_tarihi: `${todayStr}T23:59:59`,
            }).catch(() => []),
            // Bug 13: iptal edilen güzellik satışlarının fiş numaralarını da çek.
            // `getSalesWithItemsForLocalCalendarDay` zaten iptal olanları SQL'de
            // filtreliyor; bu yüzden `extraCustomerCollectionsNotOnSales` iptal
            // fişlerin CH_TAHSILAT satırını "satış yok → ek nakit" sanıyor ve
            // Klinik Paneli TAHSİLAT KPI'sı yanlış şişiyordu (20.000 IQD).
            beautyService.getCancelledReceiptNumbersForDay(todayStr).catch(() => [] as string[]),
            // Bug ekleme (12.10.2026): cari_avans (migration 194) bugünkü açık
            // avansların tutar/sayısı. POS'tan rezervasyon avansı alındığında
            // `avansService.recordAdvance` `cari_avans` tablosuna yazar; bu
            // avanslar REZERVASYON KPI'sını besler. Hata durumunda 0 dönerek
            // KPI'yı düşürmez, sadece avans katkısı eksik kalır.
            beautyService.listCariAvansRowsForDay(todayStr).catch(() => []),
        ]).then(([salesRows, kasaRows, cancelledReceipts, avansRows]) => {
            const sales = Array.isArray(salesRows) ? salesRows : [];
            const cancelledSet = new Set(
                (Array.isArray(cancelledReceipts) ? cancelledReceipts : [])
                    .map((x) => String(x ?? '').trim().toLowerCase())
                    .filter(Boolean)
            );
            const kasaRowsFiltered = Array.isArray(kasaRows)
                ? cancelledSet.size === 0
                    ? kasaRows
                    : kasaRows.filter((line) => {
                        const tip = String((line as { islem_tipi?: string }).islem_tipi ?? '').trim().toUpperCase();
                        if (tip !== 'CH_TAHSILAT') return true;
                        const ref = String((line as { islem_no?: string }).islem_no ?? '').trim().toLowerCase();
                        return !cancelledSet.has(ref);
                    })
                : [];
            setTodaySales(sales);
            setTodayAvansRows(Array.isArray(avansRows) ? avansRows : []);
            setTodayExtraCash(extraCustomerCollectionsNotOnSales(
                kasaRowsFiltered,
                sales.map((s) => ({
                    total: Number(s.total) || 0,
                    paymentMethod: s.payment_method,
                    receiptNumber: s.invoice_number,
                    paid_amount: s.paid_amount,
                    remaining_amount: s.remaining_amount,
                    payments: (s as { payments?: unknown }).payments as
                        | Array<{ method?: string; amount?: number; currency?: string }>
                        | undefined,
                })),
            ));
            // Bug 12.10.2026 — TAHSİLAT KPI'sı bugünkü KASA_GIRIS satırlarından
            // besleniyor. `kasaRowsFiltered` iptal edilen fişlerin CH_TAHSILAT
            // satırlarını zaten çıkardı; burada state'e alarak `stats.revenue`
            // useMemo'suna aktarıyoruz. Helper imzalarıyla eşleşmesi için
            // `transaction_type / sign` alanlarını da sanal olarak ekliyoruz
            // (KasaIslemi'de yoklar; helper clamp ile güvenli).
            setTodayCashLines(
                kasaRowsFiltered.map((line) => ({
                    transaction_type: String(
                        (line as { islem_tipi?: string }).islem_tipi ?? ''
                    ).trim().toUpperCase(),
                    special_code: String(
                        (line as { ozel_kod?: string }).ozel_kod ?? ''
                    ).trim().toUpperCase(),
                    amount: Math.abs(Number((line as { tutar?: number }).tutar ?? 0) || 0),
                }))
            );
        }).catch(() => {
            setTodaySales([]);
            setTodayExtraCash(0);
            setTodayAvansRows([]);
            // Bug 12.10.2026 — TAHSİLAT fallback: sorgu patlarsa KPI yine
            // mevcut davranışa (mainSales.reduce) geriler; KASA_GIRIS katkısı
            // eksik kalır ama dashboard boş ekranda kalmaz.
            setTodayCashLines([]);
        });
    }, []);

    useEffect(() => {
        if (shellV2) return;
        const paint = clinicDashboardFirstPaintBounds(todayStr);
        let cancelled = false;
        fetchClinicDashboardWidgetAppointments(paint.start, paint.end)
            .then(() => {
                if (cancelled) return;
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [shellV2, todayStr]);

    const stats = useMemo(() => {
        /**
         * Bug 21: KPI şeridi (TAHSİLAT hariç) pure helper'dan hesaplanır.
         * Yardımcı, `expectedRevenue`/`remaining` hesabını appointments
         * tablosundan bağımsız yapar (peşinatlı modda `beauty_sales` boş
         * dönse bile PRE_PAID/SCHEDULED/CONFIRMED/IN_PROGRESS dahil).
         */
        const kpis = computeClinicDayKpis({
            appointments,
            todayStr,
            dateKeyOf: beautyAppointmentDateKey,
        });
        /**
         * Peşinat fişleri (`is_deposit === true` veya `parent_sale_id != null`)
         * ana satış fişinin `paid_amount` alanına zaten yansıtılıyor; ayrıca
         * KPI'ya eklersek aynı tahsilatı iki kez sayıyoruz (ör. 20.000 peşinat
         * → rezervasyon fişi 20.000 + ana satış paid_amount 20.000 = 40.000).
         * Bu nedenle ciro-dışı peşinat fişleri KPI toplamından hariç tutulur;
         * 90 yıllık muhasebeci: "kasaya giren nakit" = ana satışların
         * ödenen kısmı; peşinat ayrıca sayılmaz, kalan cari = ana satış
         * `remaining_amount` toplamı olarak hesaplanır.
         *
         * Bug 12: iptal edilen satışlar (`payment_status` cancelled/void
         * vb.) hem ciro hem kalan cari toplamından dışlanır; aksi hâlde
         * iptal edilen randevunun cari 55.000'i günlük satışta görünmeye
         * devam ediyordu. `beautySalePocketCollected` / `beautySaleRemainingCari`
         * de kendi içinde filtreliyor; burada da açıkça dışlıyoruz.
         */
        const mainSales = todaySales.filter((sale) => {
            const s = sale as BeautySale & {
                is_deposit?: boolean | null;
                parent_sale_id?: string | null;
                payment_status?: string | null;
                notes?: string | null;
            };
            if (s.is_deposit === true || s.parent_sale_id != null) return false;
            // Yedek tanımlayıcı: migration 192 kolonları eksik/yanlış olan
            // eski peşinat fişleri için notes içindeki `deposit:1` ve
            // `parent_sale:<uuid>` tag'lerine de bakılır (Bug ARAM-collected-2x).
            const notes = String(s.notes ?? '');
            if (notes) {
                if (beautyService.parseDepositFlagFromNotes(notes)) return false;
                if (beautyService.parseParentSaleIdFromNotes(notes)) return false;
            }
            const ps = String(s.payment_status ?? '').trim().toLowerCase();
            if (ps === 'cancelled' || ps === 'canceled' || ps === 'refunded' || ps === 'void' || ps === 'iptal' || ps === 'silindi' || ps === 'deleted') return false;
            // Peşinatlı Cari Düzeltmesi (madde 4): peşinatlı modda oluşan ana
            // satış fişi `payment_status='pending'` ve `remaining_amount=0`.
            // Gerçek hizmet verilmedi → ciro/cari KPI'ya sızmamalı. Sadece
            // hizmet verildikten sonra `collectAppointmentRemainder`
            // tarafından oluşturulan `BEAUTY-MAIN-{aptId}` fişi sayılır.
            if (ps === 'pending' || ps === 'partial' || ps === 'awaiting_service') return false;
            return true;
        });
        /**
         * Bug 22: Klinik Paneli "Tahsilat" KPI'sı kullanıcının iş gereksinimine
         * göre yeniden tanımlandı. Önceki davranış `beautySalePocketCollected`
         * → yalnızca `cash + card + transfer` tahsilatı (avans/peşinat hariç).
         *
         * Senaryo (kullanıcı şikâyeti 09.10.2026):
         *  - ROZA: hizmet 50.000, avans (REZERVASYON) 15.000, kalan nakit 35.000
         *  - ARA:  hizmet 50.000, peşin nakit 50.000
         *  - Önceki KPI = 35.000 + 50.000 = 85.000 (yanlış; avans düşülmüş)
         *  - Yeni KPI    = 50.000 + 50.000 = 100.000 (hizmet tam tutarı)
         *
         * "Randevu kapanmışsa rezervasyon + kalan hizmet tutarı yansıyacak,
         * yani hizmetin tam tutarı" gereksinimi → tamamlanan randevunun
         * `total` (belge tutarı) toplamı. Avans ayrıca sayılmaz çünkü zaten
         * `total` içinde; buradaki KPI kasaya giren nakit değil,
         * **hizmetin brüt ciro** toplamıdır.
         *
         * `todayExtraCash` hariç tutuldu: bu helper `KASA_GIRIS` /
         * `CH_TAHSILAT` gibi satış dışı tahsilatları ekliyor; KPI "hizmet
         * tam tutarı" olduğu için burada yeri yok (kasa tarafı ayrı rapor).
         *
         * `remainingCari` 0: hizmet tam tutarı zaten avans dahil olduğu için
         * "kalan cari" bilgisi bu KPI'da anlamlı değil; sub-text'te göstermek
         * yanıltıcı olur (Kasa Durumu ve Cari Ekstre ayrı yerde kalan cari
         bakiyesini gösterir — burada 0 dönmek doğru).
         *
         * Bug ekleme 12.10.2026 — TAHSİLAT KPI'sı bugünkü KASA_GIRIS +
         * CH_TAHSILAT (REZERVASYON Hariç) toplamıdır. `revenueFromSales`
         * (ana satış `total`) **Hariç**: Bug 22 sonrası düzeltme (12.10.2026).
         *
         * Kök neden: randevu `status='completed'` olduğunda hizmetin bedeli
         * `cash_lines`'a `KASA_GIRIS` olarak yazılır. `beauty_sales.total`
         * ve `cash_lines.KASA_GIRIS` aynı parayı temsil eder (peşin nakit /
         * kalan nakit); ikisini birden toplamak **çift sayım** yaratır.
         *
         *   Senaryo (12.10.2026):
         *     - KASA_GIRIS              = 30.000 (NIHAT hizmet 30.000 peşin nakit)
         *     - cari_avans (status=open)= 20.000 (POS rezervasyon avansı)
         *     - ÖNCEKİ (3-katman dahil) = 30 + 30 + 0 + 20 = 80.000 (yanlış)
         *     - YENİ   (mainSales=[])   =  0 + 30 + 0 + 20 = 50.000 (doğru)
         *
         * Bug 22 semantiği korunur: hizmet tam tutarı zaten KASA_GIRIS'te
         * yansır (peşin + kalan nakit toplamı); avans ayrıca
         * `reservationFromAvans` üzerinden sayılır (REZERVASYON Hariç).
         *
         * Helper 3-katmanlı hesabı hâlâ yapıyor (test uyumu); production
         * call site yalnız KASA_GIRIS + CH_TAHSILAT (REZ Hariç) katmanını
         * kullanır. `revenueFromSales` regresyonu için ayrı bir test var.
         */
        const tahsilat = clinicDashboardTahsilatTotal({
            mainSales: [],
            cashLines: todayCashLines,
        });
        // 12.10.2026 — Kullanıcı isteği: TAHSİLAT = toplam kasaya giren nakit
        // (avans/rezervasyon dahil). REZERVASYON KPI ayrı görünmeye devam
        // eder; buradaki toplam kasaya yansıyan parayı temsil eder.
        //   Bugün 12.10.2026: 85.000 KASA_GIRIS + 55.000 cari_avans = 140.000
        //   REZERVASYON kart'ı (55.000) ise avans bilgilendirmesi olarak kalır.
        // `reservation` ve `reservationFromAvans` aşağıda hesaplanıyor; onları
        // tahsilat.revenue'a ekleyerek toplam TAHSİLAT elde edilir.
        const revenue = tahsilat.revenue;
        /**
         * Rezervasyon KPI toplamı: bugün alınan peşinat / avans fişlerinin
         * `total` toplamı. Ana satış fişleri hariç, deposit fişleri (`is_deposit`
         * veya `parent_sale_id`) ve `notes` içindeki yedek tag'ler
         * (`deposit:1`, `parent_sale:<uuid>`) dahil edilir. mainSales
         * filtresinin tersi olarak tasarlandı — aynı not-parse mantığı uygulanır.
         */
        const reservationSales = todaySales.filter((sale) => {
            const s = sale as BeautySale & {
                is_deposit?: boolean | null;
                parent_sale_id?: string | null;
                notes?: string | null;
            };
            if (s.is_deposit === true || s.parent_sale_id != null) return true;
            const notes = String(s.notes ?? '');
            if (notes) {
                if (beautyService.parseDepositFlagFromNotes(notes)) return true;
                if (beautyService.parseParentSaleIdFromNotes(notes)) return true;
            }
            return false;
        });
        const reservationInput = {
            appointments: appointments.filter((apt) => beautyAppointmentDateKey(apt) === todayStr),
            avansRows: todayAvansRows,
            depositSales: reservationSales.map((sale) => ({
                total: sale.total,
                notes: sale.notes,
                linked_appointment_id: sale.linked_appointment_id,
                sale_group_id: sale.sale_group_id,
                created_at: sale.created_at,
            })),
        };
        const reservationBox = cancelledUnclosedReservationBox(reservationInput);
        const collection = clinicPanelTahsilat({
            ...reservationInput,
            closedSaleCash: revenue,
        });
        const remainingCari = 0;

        /**
         * Bug ekleme (12.10.2026) — REZERVASYON KPI toplamı.
         * İki kaynak toplanır:
         *   - `reservationSales`: `beauty_sales` içindeki deposit fişleri
         *     (`is_deposit` / `parent_sale_id` / notes-tag — ana tablo).
         *   - `todayReservations.amount`: `rex_<firm>_<period>_cari_avans`
         *     tablosundaki bugün alınan açık avanslar (POS rezervasyon
         *     avansları, migration 194; `avansService.recordAdvance`).
         *
         * Bu iki kaynak **farklı hayat döngüsünde** oluşur:
         *   1) Cari ekstre / cari avans (cari_avans tablosu, status=open)
         *   2) Peşinat fişi (beauty_sales tablosu, is_deposit=true)
         * Aynı para iki kez sayılmaz çünkü tipik akış ya cari_avans'a ya
         * beauty_sales deposit'e düşer; iki yerde birden olan kayıt uç
         * durumdur ve muhasebe tarafında `applyAdvanceToSale`
         * `applied_sale_id` ile bağlandığında izlenebilir.
         *
         * Not: `reservationFromAvans` yukarıda TAHSİLAT formülü için bir kez
         * hesaplandı; burada yeniden hesaplamıyoruz.
         */

        return {
            completed: kpis.completed,
            pending: kpis.pending,
            inProg: kpis.inProg,
            cancelled: kpis.cancelled,
            // Tahsilat = kapanmış satışın kasaya giren tutarı.
            // Açık ve iptal peşinatı bu karta eklenmez; rezervasyon kutusundadır.
            revenue: collection,
            reservation: reservationBox.amount,
            remainingCari,
            expectedRevenue: kpis.expectedRevenue,
            remaining: kpis.remaining,
            rate: kpis.rate,
            total: kpis.total,
        };
    }, [appointments, todayStr, todaySales, todayAvansRows, todayCashLines]);

    const fmt = (n: number) => formatMoneyAmount(n, { minFrac: 0, maxFrac: 0 });

    if (shellV2) {
        return (
            <ClinicDashboardV2
                revenue={stats.revenue}
                appointmentCount={stats.total}
                cancelledCount={stats.cancelled}
                appointments={appointments}
                specialists={specialists}
                todayStr={todayStr}
            />
        );
    }

    return (
        <div
            style={{ height: '100%', overflowY: 'auto', background: T.bg }}
            className="custom-scrollbar p-3 sm:p-5"
        >

            <div style={{ marginBottom: 20 }}>
                <ClinicDashboardHero
                    revenue={stats.revenue}
                    appointmentCount={stats.total}
                    cancelledCount={stats.cancelled}
                    appointments={appointments}
                    specialists={specialists}
                    todayStr={todayStr}
                    thirdCard="occupancy"
                />
            </div>

            {/* ── KPI Strip ───────────────────────────────────────── */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 20 }}>
                <ClinicDashboardKpiCard toneKey="collection" label={tm('cebeGirenNakit')} value={fmt(stats.revenue)} sub={stats.remainingCari > 0 ? `${tm('kalanCari')}: ${fmt(stats.remainingCari)}` : undefined} icon={TrendingUp} />
                <ClinicDashboardKpiCard toneKey="reservation" label={tm('bKpiReservationLabel')} value={fmt(stats.reservation)} sub={stats.reservation > 0 ? tm('bKpiReservationSub') : tm('bKpiReservationSub')} icon={Wallet} />
                <ClinicDashboardKpiCard toneKey="completed" label={tm('bKpiCompletedLabel')} value={stats.completed} sub={tm('bKpiCompletionRateSub').replace('{n}', String(stats.rate))} icon={CheckCircle2} />
                <ClinicDashboardKpiCard toneKey="pending" label={tm('bKpiPendingLabel')} value={stats.pending} sub={tm('bKpiInProgressSub').replace('{n}', String(stats.inProg))} icon={Clock} />
                <ClinicDashboardKpiCard toneKey="cancelled" label={tm('bKpiCancelledLabel') || 'İptal'} value={stats.cancelled} icon={Activity} />
                <ClinicDashboardKpiCard toneKey="expected-revenue" label={tm('bKpiExpectedRevenue')} value={fmt(stats.expectedRevenue)} sub={tm('bKpiRemainingAppointmentsSub').replace('{n}', String(stats.remaining))} icon={Wallet} />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <ClinicDashboardV2Board
                    revenue={stats.revenue}
                    appointmentCount={stats.total}
                    appointments={appointments}
                    specialists={specialists}
                    todayStr={todayStr}
                />
            </div>
        </div>
    );
}
