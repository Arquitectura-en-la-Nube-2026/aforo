// Shapes the harness reads at the boundary (contracts/openapi/*.yaml). Only the fields tests use.
export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'EXPIRED' | 'REFUND_PENDING';
export type SaleState = 'SCHEDULED' | 'OPEN' | 'CLOSED';

export interface EventDto {
  id: string;
  name: string;
  saleState: SaleState;
  salesRules: {
    maxTicketsPerPerson: number;
    reservationTtlSeconds: number;
    openingWindowSeconds: number;
  } | null;
  sectors: { id: string; name: string; capacity: number; priceCents: number; currency: 'COP' }[];
}

export interface AvailabilityDto {
  sectors: {
    sectorId: string;
    name: string;
    capacity: number;
    available: number;
    priceCents: number;
    currency: 'COP';
  }[];
}

export interface OrderCreatedDto {
  orderId: string;
  status: OrderStatus;
  reservationId: string;
  expiresAt: string;
  unitPriceCents: number;
  totalCents: number;
  currency: 'COP';
}

export interface PaymentIntentDto {
  paymentId: string;
  checkoutUrl: string;
  expiresAt: string;
}

export interface ProblemDto {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  correlationId?: string;
}
