#import "Spotify.h"
#import <AppKit/AppKit.h>

// Property and command codes come from Spotify.app's scripting dictionary.
static NSAppleEventDescriptor *Property(DescType code, NSAppleEventDescriptor *container) {
    NSAppleEventDescriptor *record = [NSAppleEventDescriptor recordDescriptor];
    [record setDescriptor:[NSAppleEventDescriptor descriptorWithTypeCode:typeProperty] forKeyword:keyAEDesiredClass];
    [record setDescriptor:[NSAppleEventDescriptor descriptorWithEnumCode:formPropertyID] forKeyword:keyAEKeyForm];
    [record setDescriptor:[NSAppleEventDescriptor descriptorWithTypeCode:code] forKeyword:keyAEKeyData];
    [record setDescriptor:container ?: [NSAppleEventDescriptor nullDescriptor] forKeyword:keyAEContainer];
    return [record coerceToDescriptorType:typeObjectSpecifier];
}

static NSAppleEventDescriptor *Send(NSAppleEventDescriptor *target, AEEventClass suite, AEEventID command,
                                    NSAppleEventDescriptor *object, NSInteger *status) {
    NSAppleEventDescriptor *event = [NSAppleEventDescriptor appleEventWithEventClass:suite eventID:command
        targetDescriptor:target returnID:kAutoGenerateReturnID transactionID:kAnyTransactionID];
    if (object) [event setParamDescriptor:object forKeyword:keyDirectObject];
    NSError *error = nil;
    NSAppleEventDescriptor *reply = [event sendEventWithOptions:NSAppleEventSendDefaultOptions timeout:5 error:&error];
    *status = error ? error.code : [reply paramDescriptorForKeyword:keyErrorNumber].int32Value;
    return [reply paramDescriptorForKeyword:keyDirectObject];
}

static NSDictionary *Failure(NSInteger status) {
    if (status == procNotFound || status == connectionInvalid) return @{@"state": @"closed"};
    return @{@"state": status == errAEEventNotPermitted ? @"denied" : @"unavailable"};
}

static NSDictionary *ReadSpotify(NSString *action) {
    NSRunningApplication *app = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.spotify.client"].firstObject;
    if (!app || app.terminated) return @{@"state": @"closed"};
    // Address the existing process so even quitting mid-request cannot launch Spotify.
    NSAppleEventDescriptor *target = [NSAppleEventDescriptor descriptorWithProcessIdentifier:app.processIdentifier];
    NSInteger status = 0;
    if (![action isEqual:@"status"]) {
        NSDictionary *commands = @{@"previous": @((AEEventID)'Prev'), @"next": @((AEEventID)'Next'),
                                   @"play": @((AEEventID)'Play'), @"pause": @((AEEventID)'Paus')};
        AEEventID command = [commands[action] unsignedIntValue];
        Send(target, 'spfy', command, nil, &status);
        if (status) return Failure(status);
    }
    OSType state = Send(target, kAECoreSuite, kAEGetData, Property('pPlS', nil), &status).enumCodeValue;
    if (status) return Failure(status);
    if (state != 'kPSP' && state != 'kPSp') return @{@"state": @"idle"};
    NSAppleEventDescriptor *track = Property('pTrk', nil);
    NSString *title = Send(target, kAECoreSuite, kAEGetData, Property('pnam', track), &status).stringValue;
    if (status) return Failure(status);
    if (!title.length) return @{@"state": @"idle"};
    NSString *artist = Send(target, kAECoreSuite, kAEGetData, Property('pArt', track), &status).stringValue;
    if (status) return Failure(status);
    NSString *cover = Send(target, kAECoreSuite, kAEGetData, Property('aUrl', track), &status).stringValue;
    NSURL *artworkURL = cover.length ? [NSURL URLWithString:cover] : nil;
    BOOL hasCover = !status && [artworkURL.scheme.lowercaseString isEqual:@"https"] && artworkURL.host.length;
    return @{@"state": @"track", @"title": title, @"artist": artist ?: @"", @"playing": @(state == 'kPSP'),
             @"artworkURL": hasCover ? artworkURL.absoluteString : @""};
}

@implementation Spotify {
    NSURL *_page;
    dispatch_queue_t _queue;
}
- (instancetype)initWithPage:(NSURL *)page {
    if ((self = [super init])) {
        _page = page.URLByStandardizingPath;
        _queue = dispatch_queue_create("local.palantir.spotify", DISPATCH_QUEUE_SERIAL);
    }
    return self;
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
    NSURL *url = message.frameInfo.request.URL;
    if (!message.frameInfo.isMainFrame || !url.isFileURL || ![url.URLByStandardizingPath.path isEqual:_page.path] ||
        ![@[@"status", @"play", @"pause", @"previous", @"next"] containsObject:message.body]) {
        reply(nil, @"Unsupported Spotify request.");
        return;
    }
    NSString *action = message.body;
    dispatch_async(_queue, ^{
        NSDictionary *result = ReadSpotify(action);
        dispatch_async(dispatch_get_main_queue(), ^{ reply(result, nil); });
    });
}
@end
