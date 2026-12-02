'use strict';
// S5 only: the real broker of K22 (DECISIONS.md #11). One Pub/Sub emulator container per suite,
// driven through its REST API with fetch. The emulator pushes to the host through
// host.docker.internal (mapped to the Docker host gateway), where the services listen on 0.0.0.0.
// Not a *.test.cjs file, so run.sh never runs it as a suite.
const fs = require('node:fs');
const { logFile } = require('../harness/util.cjs');

// Pinned in .github/workflows/p2-integration-tests.yml (pre-pulled by the s5 job).
const IMAGE = process.env.PUBSUB_EMULATOR_IMAGE || 'gcr.io/google.com/cloudsdktool/google-cloud-cli:590.0.1-emulators';
const PORT = 8085;
const HOST_FROM_CONTAINER = 'host.docker.internal';

/**
 * startPubSubEmulator({ projectId }) →
 *   { host, projectId, hostUrl(port), createTopic(t), createPushSubscription(s, t, endpoint),
 *     createPullSubscription(s, t), pull(s), ack(s, ackIds), drain(s), stop() }
 * `host` is `<host>:<mappedPort>`: the value of PUBSUB_EMULATOR_HOST for the services.
 */
async function startPubSubEmulator({ projectId = 'test' } = {}) {
  const { GenericContainer, Wait } = require('testcontainers');
  const log = fs.createWriteStream(logFile('pubsub-emulator'));
  const container = await new GenericContainer(IMAGE)
    .withCommand(['gcloud', 'beta', 'emulators', 'pubsub', 'start', `--host-port=0.0.0.0:${PORT}`, `--project=${projectId}`])
    .withExposedPorts(PORT)
    .withExtraHosts([{ host: HOST_FROM_CONTAINER, ipAddress: 'host-gateway' }])
    .withWaitStrategy(Wait.forLogMessage(/Server started, listening on/))
    .withStartupTimeout(120000)
    .withLogConsumer((stream) => stream.pipe(log))
    .start();

  const host = `${container.getHost()}:${container.getMappedPort(PORT)}`;
  const base = `http://${host}/v1/projects/${encodeURIComponent(projectId)}`;

  async function call(method, path, body) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Pub/Sub emulator ${method} ${path}: ${response.status} ${text}`);
    return text ? JSON.parse(text) : {};
  }

  const topicName = (topic) => `projects/${projectId}/topics/${topic}`;

  const emulator = {
    host,
    projectId,
    /** URL the container uses to reach a port on the host (push endpoints). */
    hostUrl: (port) => `http://${HOST_FROM_CONTAINER}:${port}`,
    createTopic: (topic) => call('PUT', `/topics/${encodeURIComponent(topic)}`, {}),
    /** Push subscription; ack deadline 60 s like infra (contract A). */
    createPushSubscription: (subscription, topic, pushEndpoint) =>
      call('PUT', `/subscriptions/${encodeURIComponent(subscription)}`, {
        topic: topicName(topic),
        pushConfig: { pushEndpoint },
        ackDeadlineSeconds: 60,
      }),
    /** Pull subscription: the test's probe on the broker (oracle on the connector). */
    createPullSubscription: (subscription, topic) =>
      call('PUT', `/subscriptions/${encodeURIComponent(subscription)}`, { topic: topicName(topic), ackDeadlineSeconds: 60 }),
    /**
     * One pull (returnImmediately). Returns [{ ackId, pubsubMessageId, attributes, text, json }],
     * where `json` is the decoded body (null if it is not JSON).
     */
    pull: async (subscription, maxMessages = 10) => {
      const body = await call('POST', `/subscriptions/${encodeURIComponent(subscription)}:pull`, {
        maxMessages,
        returnImmediately: true,
      });
      return (body.receivedMessages ?? []).map(({ ackId, message }) => {
        const text = Buffer.from(message.data ?? '', 'base64').toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        return { ackId, pubsubMessageId: message.messageId, attributes: message.attributes ?? {}, text, json };
      });
    },
    ack: (subscription, ackIds) =>
      ackIds.length === 0
        ? Promise.resolve({})
        : call('POST', `/subscriptions/${encodeURIComponent(subscription)}:acknowledge`, { ackIds }),
    /** Pulls and acks until the subscription returns nothing (isolation between tests). */
    drain: async (subscription) => {
      for (let i = 0; i < 20; i += 1) {
        const messages = await emulator.pull(subscription, 100);
        if (messages.length === 0) return;
        await emulator.ack(subscription, messages.map((m) => m.ackId));
      }
    },
    stop: () => container.stop(),
  };
  return emulator;
}

module.exports = { startPubSubEmulator };
