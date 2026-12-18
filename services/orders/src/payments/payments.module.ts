import { Logger, Module } from '@nestjs/common';
import { HttpClient, ServiceAuthClient } from '../common';
import { APP_CONFIG, AppConfig } from '../config/config';
import { JSON_HTTP, JsonHttp } from '../http/http.module';
import { HttpPaymentGateway } from './http-payment-gateway';
import { PAYMENT_GATEWAY } from './payment-gateway';
import { PaymentsRepository } from './payments.repository';
import { buildResilience } from './resilience';

@Module({
  providers: [
    PaymentsRepository,
    {
      provide: PAYMENT_GATEWAY,
      inject: [APP_CONFIG, JSON_HTTP, ServiceAuthClient],
      useFactory: (config: AppConfig, http: JsonHttp, auth: ServiceAuthClient) => {
        const logger = new Logger('PaymentGateway');
        const resilience = buildResilience(config.resilience, { log: (e) => logger.log(e) });
        const d = config.deadline;
        const deadline = d.enabled
          ? {
              minRemainingMs: d.minRemainingMs,
              safetyMarginMs: d.safetyMarginMs,
              responseTimeoutMs: config.http.responseTimeoutMs,
              httpFor: (responseTimeoutMs: number) =>
                new HttpClient({ connectTimeoutMs: config.http.connectTimeoutMs, responseTimeoutMs }),
              log: (e: Record<string, unknown>) => logger.log(e),
            }
          : undefined;
        return new HttpPaymentGateway(config.paymentGatewayUrl, http, (aud) => auth.header(aud), resilience, deadline);
      },
    },
  ],
  exports: [PAYMENT_GATEWAY, PaymentsRepository],
})
export class PaymentsModule {}
