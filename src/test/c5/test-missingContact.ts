// C5: missingContact (#432625). A 2xx to a REGISTER without a Contact of
// this UA fails the pending registration, instead of leaving it pending.

import type { UnRegisteredEvent } from '../../UA';
import { buildResponse, method } from '../include/sipMessage';
import TestSocket from '../include/TestSocket';
import { stopUA } from '../include/ua';
import { settle, startedUA } from './include/peers';

import '../include/common';

/**
 * A registrar that answers 200 with the given Contact header fields only.
 */
class ForgetfulRegistrar extends TestSocket {
	constructor(private readonly contacts: string[]) {
		super();
	}

	protected override onRequest(request: string): void {
		if (method(request) === 'REGISTER') {
			this.receive(
				buildResponse(request, 200, {
					toTag: 'registrartag',
					extraHeaders: this.contacts.map(contact => `Contact: ${contact}`),
				})
			);
		}
	}
}

async function register(contacts: string[]): Promise<{
	failed: UnRegisteredEvent[];
	registered: number;
}> {
	const ua = await startedUA(new ForgetfulRegistrar(contacts), {
		register: true,
	});

	const failed: UnRegisteredEvent[] = [];
	let registered = 0;

	ua.on('registrationFailed', event => failed.push(event));
	ua.on('registered', () => registered++);

	await settle();
	await stopUA(ua);

	return { failed, registered };
}

describe('C5: a 2xx to a REGISTER without our Contact', () => {
	test('with no Contact at all, the registration fails', async () => {
		const { failed, registered } = await register([]);

		expect(registered).toBe(0);
		expect(failed.map(event => event.cause)).toEqual(['Missing Contact']);
		expect(failed[0]?.response?.status_code).toBe(200);
	});

	test('with the Contact of another binding only, the registration fails', async () => {
		const { failed, registered } = await register([
			'<sip:someone-else@192.0.2.9;transport=ws>;expires=600',
		]);

		expect(registered).toBe(0);
		expect(failed.map(event => event.cause)).toEqual(['Missing Contact']);
	});
});
