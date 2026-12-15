// C5: nonrtc. A call placed with the option 'nonrtc' is a NonRTCSession: an
// INVITE session for CSTA call control, whose requests carry an application
// body instead of SDP, without any WebRTC media.

import { once } from 'events';
import { NonRTCSession } from '../../NonRTCSession';
import type { InfoEvent } from '../../RTCSession';
import { body, header, status } from '../include/sipMessage';
import { installWebRTC, MockRTCPeerConnection } from '../include/webrtc';
import {
	CalleePeer,
	finish,
	PEER_URI,
	settle,
	startedUA,
} from './include/peers';

import '../include/common';

const CSTA = 'application/csta+xml';
const REQUEST = '<RequestSystemStatus/>';
const RESPONSE = '<RequestSystemStatusResponse/>';

/**
 * A browser whose RTCPeerConnection must not be used. RTCSession.connect()
 * still checks that it exists, and the answer still goes through an
 * RTCSessionDescription. NonRTCSession creates an empty MediaStream.
 */
function installUnusableWebRTC(): void {
	const globals = globalThis as Record<string, unknown>;

	class RTCPeerConnection {
		constructor() {
			throw new Error('a NonRTCSession must not use WebRTC');
		}
	}

	globals['RTCPeerConnection'] = RTCPeerConnection;
	globals['window'] = { RTCPeerConnection };
	globals['RTCSessionDescription'] = class {
		constructor(readonly init: { type: string; sdp: string }) {}
	};
	globals['MediaStream'] = class {
		getTracks(): [] {
			return [];
		}
	};
}

async function cstaCall(socket: CalleePeer): Promise<{
	ua: Awaited<ReturnType<typeof startedUA>>;
	session: NonRTCSession;
}> {
	const ua = await startedUA(socket);

	const session = ua.call(PEER_URI, {
		nonrtc: true,
		extraHeaders: [
			`Content-Type: ${CSTA}`,
			'Content-Disposition: signal; handling=required',
		],
		mediaConstraints: { audio: false, video: false },
	});

	// Where the PAL puts its CSTA request. A NonRTCSession reports
	// 'connecting' asynchronously, so listening here is in time.
	session.on('connecting', ({ request }) => {
		request.body = REQUEST;
	});

	await once(session, 'confirmed');

	return { ua, session: session as NonRTCSession };
}

describe('C5: NonRTCSession', () => {
	beforeEach(() => {
		installUnusableWebRTC();
	});

	test('the INVITE carries the CSTA body, and the answer is taken', async () => {
		const socket = new CalleePeer([
			{ code: 100 },
			{ code: 200, body: RESPONSE, contentType: CSTA },
		]);
		const { ua, session } = await cstaCall(socket);

		await finish(ua, session);

		expect(session).toBeInstanceOf(NonRTCSession);
		expect(header(socket.invite, 'Content-Type')).toBe(CSTA);
		expect(header(socket.invite, 'Content-Disposition')).toBe(
			'signal; handling=required'
		);
		expect(body(socket.invite)).toBe(REQUEST);
		expect(socket.requests('ACK')).toHaveLength(1);
		expect(socket.requests('BYE')).toHaveLength(1);
	});

	test('sendInfo() reports the body of the response as newInfo', async () => {
		const socket = new CalleePeer([
			{ code: 100 },
			{ code: 200, body: RESPONSE, contentType: CSTA },
		]);
		const { ua, session } = await cstaCall(socket);

		socket.inDialogReplies.set('INFO', {
			code: 200,
			body: '<MakeCallResponse/>',
			contentType: CSTA,
		});

		const reported: string[] = [];

		// The INFO sent, as upstream reports it, then the response to it.
		session.on('newInfo', ({ originator, response }: InfoEvent) =>
			reported.push(`${originator}:${response?.body ?? ''}`)
		);
		session.sendInfo(CSTA, '<MakeCall/>');

		await settle();
		await finish(ua, session);

		const info = socket.requests('INFO')[0]!;

		expect(header(info, 'Content-Type')).toBe(CSTA);
		expect(body(info)).toBe('<MakeCall/>');
		expect(reported).toEqual(['local:', 'remote:<MakeCallResponse/>']);
	});

	test('an INFO from the server is reported and answered', async () => {
		const socket = new CalleePeer([
			{ code: 100 },
			{ code: 200, body: RESPONSE, contentType: CSTA },
		]);
		const { ua, session } = await cstaCall(socket);

		const reported: string[] = [];

		session.on('newInfo', ({ originator, request }) =>
			reported.push(`${originator}:${request?.body}`)
		);
		socket.sendInDialog('INFO', [], {
			contentType: CSTA,
			body: '<DeliveredEvent/>',
		});

		await settle();
		await finish(ua, session);

		expect(reported).toEqual(['remote:<DeliveredEvent/>']);
		expect(status(socket.responses('INFO')[0]!)).toBe(200);
	});

	test('without the option, a call is a plain RTCSession', async () => {
		installWebRTC();

		const socket = new CalleePeer();
		const ua = await startedUA(socket);

		const session = ua.call(PEER_URI, {
			mediaConstraints: { audio: true, video: false },
		});

		await once(session, 'confirmed');
		await finish(ua, session);

		expect(session).not.toBeInstanceOf(NonRTCSession);
		expect(session.connection).toBeInstanceOf(MockRTCPeerConnection);
	});
});
