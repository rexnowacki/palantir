#import "MacSettings.h"
#import <Carbon/Carbon.h>
#import <ServiceManagement/ServiceManagement.h>

static NSArray<NSString *> *Actions(void) {
    return @[@"toggle", @"reset", @"mini", @"show"];
}

@interface MacSettings ()
@property(copy) void (^command)(NSString *);
@end

static OSStatus HandleShortcut(EventHandlerCallRef handler, EventRef event, void *context) {
    EventHotKeyID key;
    if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL, sizeof(key), NULL, &key) != noErr ||
        key.signature != 'Plnt' || key.id >= Actions().count) return eventNotHandledErr;
    MacSettings *settings = (__bridge MacSettings *)context;
    settings.command(Actions()[key.id]);
    return noErr;
}

@implementation MacSettings {
    NSURL *_page;
    EventHotKeyRef _keys[4];
    EventHandlerRef _handler;
    NSMutableDictionary<NSString *, NSNumber *> *_bindings;
    NSString *_startupError;
}

+ (BOOL)menuOnly { return [NSUserDefaults.standardUserDefaults boolForKey:@"menuOnly"]; }

- (instancetype)initWithPage:(NSURL *)page command:(void (^)(NSString *))command {
    if ((self = [super init])) {
        _page = page.URLByStandardizingPath;
        _command = [command copy];
        _bindings = [NSMutableDictionary dictionary];
        EventTypeSpec type = { kEventClassKeyboard, kEventHotKeyPressed };
        InstallApplicationEventHandler(HandleShortcut, 1, &type, (__bridge void *)self, &_handler);
        NSDictionary *saved = [NSUserDefaults.standardUserDefaults dictionaryForKey:@"shortcuts"];
        for (NSString *action in Actions()) {
            NSString *failure = [self bind:action digit:[saved[action] integerValue]];
            if (failure) _startupError = failure;
        }
    }
    return self;
}

- (void)dealloc {
    for (NSUInteger i = 0; i < Actions().count; i++) if (_keys[i]) UnregisterEventHotKey(_keys[i]);
    if (_handler) RemoveEventHandler(_handler);
}

- (NSString *)bind:(NSString *)action digit:(NSInteger)digit {
    static const UInt32 codes[] = {0, kVK_ANSI_1, kVK_ANSI_2, kVK_ANSI_3, kVK_ANSI_4, kVK_ANSI_5,
                                   kVK_ANSI_6, kVK_ANSI_7, kVK_ANSI_8, kVK_ANSI_9};
    NSUInteger index = [Actions() indexOfObject:action];
    if (index == NSNotFound || digit < 0 || digit > 9) return @"Invalid shortcut.";
    if ([_bindings[action] isEqual:@(digit)]) return nil;
    EventHotKeyRef replacement = NULL;
    if (digit) {
        if ([_bindings.allValues containsObject:@(digit)]) return @"Another palantir action uses this shortcut.";
        EventHotKeyID key = {'Plnt', (UInt32)index};
        if (!_handler || RegisterEventHotKey(codes[digit], cmdKey | optionKey | shiftKey, key,
            GetApplicationEventTarget(), 0, &replacement) != noErr) {
            return [NSString stringWithFormat:@"⌥⇧⌘%ld is unavailable. Choose another shortcut.", (long)digit];
        }
    }
    // Keep the old registration until the replacement has succeeded.
    if (_keys[index]) UnregisterEventHotKey(_keys[index]);
    _keys[index] = replacement;
    _bindings[action] = @(digit);
    return nil;
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
    if (!message.frameInfo.isMainFrame || ![message.frameInfo.request.URL.URLByStandardizingPath.path isEqual:_page.path] ||
        ![message.body isKindOfClass:NSDictionary.class]) {
        reply(nil, @"Unsupported settings request.");
        return;
    }
    NSString *key = message.body[@"key"];
    NSNumber *value = message.body[@"value"];
    if (![key isKindOfClass:NSString.class] || ![value isKindOfClass:NSNumber.class]) {
        reply(nil, @"Invalid settings request.");
        return;
    }
    NSUserDefaults *prefs = NSUserDefaults.standardUserDefaults;
    SMAppService *login = SMAppService.mainAppService;
    NSString *error = nil;
    if ([key isEqual:@"menuOnly"]) {
        if ([NSApp setActivationPolicy:value.boolValue ? NSApplicationActivationPolicyAccessory : NSApplicationActivationPolicyRegular]) {
            [prefs setBool:value.boolValue forKey:@"menuOnly"];
        } else error = @"Could not change Dock visibility.";
    } else if ([key isEqual:@"login"]) {
        NSError *failure = nil;
        BOOL ok = value.boolValue ? [login registerAndReturnError:&failure] : [login unregisterAndReturnError:&failure];
        if (!ok) error = failure.localizedDescription ?: @"Could not change login settings.";
    } else if ([key isEqual:@"read"]) {
        error = _startupError;
    } else {
        if ([key isEqual:@"disable"]) {
            for (NSString *action in Actions()) [self bind:action digit:0];
        } else error = [self bind:key digit:value.integerValue];
        if (!error) {
            _startupError = nil;
            [prefs setObject:_bindings forKey:@"shortcuts"];
        }
    }
    NSMutableDictionary *state = [NSMutableDictionary dictionary];
    for (NSString *action in Actions()) state[action] = _bindings[action] ?: @0;
    state[@"menuOnly"] = @([MacSettings menuOnly]);
    state[@"approval"] = @(login.status == SMAppServiceStatusRequiresApproval);
    state[@"login"] = @(login.status == SMAppServiceStatusEnabled || login.status == SMAppServiceStatusRequiresApproval);
    state[@"error"] = error ?: @"";
    reply(state, nil);
}
@end
