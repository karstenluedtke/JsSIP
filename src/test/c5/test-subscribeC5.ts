// C5: subscribeC5. UA.subscribeC5() creates a C5 client Subscription: it
// sends the SUBSCRIBE, takes the NOTIFYs the UA routes to it, and ends with
// an un-SUBSCRIBE.

import type {
	Subscription,
	SubscriptionEndEvent,
	SubscriptionNotifyEvent,
} from '../../Subscription';
import {
	buildRequest,
	buildResponse,
	header,
	headers,
	method,
	status,
} from '../include/sipMessage';
import TestSocket from '../include/TestSocket';
import { finish, LOCAL_CONTACT, settle, startedUA } from './include/peers';

import '../include/common';

const TARGET = 'sip:presence@example.com';
const EVENT = 'as-feature-event';
const NOTIFIER_TAG = 'notifiertag';

/**
 * A notifier: it accepts each SUBSCRIBE and reports the state at once in a
 * NOTIFY, a terminated one for an un-SUBSCRIBE.
 */
class NotifierSocket extends TestSocket {
	private cseq = 0;

	protected override onRequest(request: string): void {
		if (method(request) !== 'SUBSCRIBE') {
			return;
		}

		const expires = Number(header(request, 'Expires'));

		this.receive(
			buildResponse(request, 200, {
				toTag: NOTIFIER_TAG,
				extraHeaders: [
					`Expires: ${expires}`,
					'Contact: <sip:presence@192.0.2.5>',
				],
			}),
			this.notify(
				request,
				expires > 0 ? `active;expires=${expires}` : 'terminated;reason=timeout',
				expires > 0 ? '<state>on</state>' : undefined
			)
		);
	}

	/**
	 * A NOTIFY within the subscription dialog of the given SUBSCRIBE.
	 */
	notify(subscribe: string, state: string, payload?: string): string {
		return buildRequest('NOTIFY', LOCAL_CONTACT, {
			from: `${header(subscribe, 'To').replace(/;tag=.*$/, '')};tag=${NOTIFIER_TAG}`,
			to: header(subscribe, 'From'),
			callId: header(subscribe, 'Call-ID'),
			cseq: ++this.cseq,
			extraHeaders: [
				`Event: ${EVENT}`,
				`Subscription-State: ${state}`,
				'Contact: <sip:presence@192.0.2.5>',
			],
			contentType: payload ? 'application/x-as-feature-event+xml' : undefined,
			body: payload,
		});
	}
}

describe('C5: UA.subscribeC5()', () => {
	test('subscribes, takes the NOTIFYs and unsubscribes', async () => {
		const socket = new NotifierSocket();
		const ua = await startedUA(socket);

		const events: string[] = [];
		const notified: SubscriptionNotifyEvent[] = [];
		let ended: SubscriptionEndEvent | undefined;

		const subscription: Subscription = ua.subscribeC5(TARGET, EVENT, {
			extraHeaders: ['Accept: application/x-as-feature-event+xml'],
			expires: 600,
			eventHandlers: {
				accepted: () => events.push('accepted'),
				confirmed: () => events.push('confirmed'),
				notify: event => {
					events.push('notify');
					notified.push(event);
				},
				ended: event => {
					events.push('ended');
					ended = event;
				},
			},
		});

		await settle();

		const active = subscription.active;

		subscription.unsubscribe();

		await settle();
		await finish(ua);

		const [subscribe, unsubscribe] = socket.requests('SUBSCRIBE');

		expect(header(subscribe!, 'Event')).toBe(EVENT);
		expect(header(subscribe!, 'Expires')).toBe('600');
		expect(headers(subscribe!, 'Accept')).toEqual([
			'application/x-as-feature-event+xml',
		]);
		expect(header(unsubscribe!, 'Expires')).toBe('0');
		expect(header(unsubscribe!, 'Call-ID')).toBe(header(subscribe!, 'Call-ID'));

		expect(active).toBe(true);
		expect(events).toEqual(['accepted', 'confirmed', 'notify', 'ended']);
		expect(notified[0]?.info.body).toBe('<state>on</state>');
		// Ended by the 200 to the un-SUBSCRIBE.
		expect(ended?.originator).toBe('local');

		// NOTE: The subscription is gone by the time the final NOTIFY arrives,
		// so that one is answered 481, as with the 3.13 version.
		expect(
			socket.responses('NOTIFY').map(response => status(response))
		).toEqual([200, 481]);
	});

	test('a NOTIFY for no subscription is still turned down', async () => {
		const socket = new NotifierSocket();
		const ua = await startedUA(socket);

		socket.receive(
			socket.notify(
				buildRequest('SUBSCRIBE', TARGET, {
					from: '<sip:alice@example.com>;tag=unknown',
					to: `<${TARGET}>`,
					callId: 'no-such-subscription',
					cseq: 1,
				}),
				'active;expires=60',
				'<state>on</state>'
			)
		);

		await settle();
		await finish(ua);

		expect(
			socket.responses('NOTIFY').map(response => status(response))
		).toEqual([481]);
	});
});
