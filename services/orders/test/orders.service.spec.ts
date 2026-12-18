import { Logger } from '@nestjs/common';
import { AppConfig } from '../src/config/config';
import { InventoryClient } from '../src/inventory-client/inventory.client';
import { PaymentGateway } from '../src/payments/payment-gateway';
import { PaymentsRepository } from '../src/payments/payments.repository';
import { OrderRow, OrdersRepository } from '../src/orders/orders.repository';
import { OrdersService } from '../src/orders/orders.service';

describe('OrdersService.createOrder', () => {
  afterEach(() => jest.restoreAllMocks());

  it('logs order_created with the serviceVersion of the running revision', async () => {
    const expiresAt = new Date('2026-12-17T20:00:00.000Z');
    const inventory = {
      createReservation: jest.fn().mockResolvedValue({
        reservationId: 'r-1',
        expiresAt,
        unitPriceCents: 1000,
        totalCents: 2000,
      }),
    } as unknown as InventoryClient;
    const orders = {
      insert: jest.fn(async (o: Partial<OrderRow>) => ({ ...o, status: 'PENDING_PAYMENT', createdAt: new Date(), paidAt: null })),
    } as unknown as OrdersRepository;
    const config = { serviceVersion: 'aforo-orders-00042-abc' } as AppConfig;
    const service = new OrdersService(config, orders, {} as PaymentsRepository, inventory, {} as PaymentGateway);
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    const created = await service.createOrder('b-1', { eventId: 'e-1', sectorId: 's-1', quantity: 2 }, 'k-1');

    expect(log).toHaveBeenCalledWith({
      event: 'order_created',
      orderId: created.orderId,
      reservationId: 'r-1',
      serviceVersion: 'aforo-orders-00042-abc',
    });
  });
});

describe("T1' X-Request-Deadline on the inventory call", () => {
  const build = (deadlineIntoInventory: boolean) => {
    const request = jest.fn().mockResolvedValue({
      status: 201,
      body: { reservationId: 'r-1', expiresAt: new Date(), unitPriceCents: 1000, totalCents: 2000 },
    });
    const orders = {
      insert: jest.fn(async (o: Partial<OrderRow>) => ({ ...o, status: 'PENDING_PAYMENT', createdAt: new Date(), paidAt: null })),
    } as unknown as OrdersRepository;
    const config = {
      serviceVersion: 'v',
      deadlineIntoInventory,
      http: { responseTimeoutMs: 2000 },
      inventoryUrl: 'http://inv',
    } as AppConfig;
    const client = new InventoryClient(config, { request } as never, { header: async () => ({}) } as never);
    const service = new OrdersService(config, orders, {} as PaymentsRepository, client, {} as PaymentGateway);
    return { service, request };
  };
  const dto = { eventId: 'e-1', sectorId: 's-1', quantity: 2 };

  afterEach(() => jest.restoreAllMocks());

  it('sends now + response timeout as epoch ms when on', async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { service, request } = build(true);
    const before = Date.now();
    await service.createOrder('b-1', dto, 'k-1');
    const after = Date.now();
    const value = Number(request.mock.calls[0][0].headers['x-request-deadline']);
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(before + 2000);
    expect(value).toBeLessThanOrEqual(after + 2000);
  });

  it('sends no header when off', async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { service, request } = build(false);
    await service.createOrder('b-1', dto, 'k-1');
    expect(request.mock.calls[0][0].headers).not.toHaveProperty('x-request-deadline');
  });
});
